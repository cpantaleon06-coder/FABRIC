// A team of agents on one goal. The coordinator is this code, not a model: it gives each task to an
// agent, runs them at the same time under one shared budget of model calls, checks every fact against
// the site's own record, and sends a task that failed that check to an independent reviewer, once.
// What is still wrong after that is left open for a person. Each attempt is an ordinary execution
// with its own receipt, so what the team says can be worked out again from the receipts alone.
import { canonicalJson, parseJsonOnly, sha256 } from "@fabric/core";
import { loadVerifiedActions } from "./direct-runtime.ts";
import { inspectArtifact } from "./inspect.ts";
import { runLifecycle, type LifecycleRun } from "./lifecycle.ts";
import { verifyReceipt, type Receipt, type ReceiptCheck } from "./receipt.ts";
import type { ExecuteHooks, RuntimeRegistry } from "./runtime.ts";
import { checkSignature, signHash, type Signature } from "./signing.ts";
import { executionCondition, referentialIntegrity, type Oracle, type Validator } from "./validators.ts";

export type Facts = Record<string, unknown>;
export type TeamTask = { id: string; title: string; network: string; prompt: string; facts: Record<string, "number" | "string" | "boolean"> };
export type TeamPlan = {
  id: string; version: number; goal: string; tasks: TeamTask[];
  reviewer: string; // the network that takes a task whose agent failed or was wrong
  source: (read: (action: string, args: object) => Promise<any>) => Promise<Facts>; // the site's own record of every fact, read by code
};
export type Attempt = {
  task: string; network: string;
  why: "plan" | "resumed" | "review" | "reassigned" | "person"; // review: its facts were wrong; reassigned: it gave none
  granted: number; // model calls set aside for it before it started
  used: number | null; // null: its end was never seen, so all that was granted counts as spent
  status: string; // RUNNING, INTERRUPTED or the execution's last status
  execution_id: string | null;
};
export type TeamSession = { schema: "fabric.team/1"; id: string; plan: { id: string; version: number }; budget: number; source: Facts | null; started_at: string; attempts: Attempt[] };
export type Receipts = ReadonlyMap<string, Receipt>;

export const CALLS_PER_ATTEMPT = 8;
const MIN_CALLS = 2; // one to ask for a tool and one to answer

export const newTeam = (plan: TeamPlan, budget: number): TeamSession => {
  if (!Number.isInteger(budget) || budget < MIN_CALLS) throw new Error(`the budget must be a whole number of model calls, ${MIN_CALLS} or more`);
  return { schema: "fabric.team/1", id: crypto.randomUUID(), plan: { id: plan.id, version: plan.version }, budget, source: null, started_at: new Date().toISOString(), attempts: [] };
};
export const spentCalls = (s: TeamSession) => s.attempts.reduce((n, a) => n + (a.used ?? a.granted), 0);
const modelCalls = (events: { type: string; data: Record<string, unknown> }[]) => events.filter((e) => e.type === "operation" && e.data.kind === "model_call").length;

// The facts an answer gives, or null when it is not exactly the object the task asked for.
function readFacts(task: Pick<TeamTask, "facts">, text: string | undefined): Facts | null {
  try {
    const data = parseJsonOnly(text ?? "") as Facts;
    const names = Object.keys(task.facts);
    return data && typeof data === "object" && Object.keys(data).length === names.length && names.every((n) => Object.hasOwn(data, n) && typeof data[n] === task.facts[n]) ? data : null;
  } catch { return null; }
}
const answerOf = (t: Pick<TeamTask, "facts">, r: Receipt | undefined) => (r?.outcome.status === "COMPLETED" ? readFacts(t, r.result.payload?.text) : null);
const receiptOf = (a: Attempt, receipts: Receipts) => (a.execution_id ? receipts.get(a.execution_id) : undefined);
// Right: the run passed every check of its own, and its facts are the site's as last read.
const isRight = (t: TeamTask, r: Receipt | undefined, source: Facts | null) => {
  const facts = answerOf(t, r);
  return !!facts && !!source && r!.verification.technical_status === "INDEPENDENTLY_VERIFIED" && Object.keys(facts).every((n) => facts[n] === source[n]);
};

type PlanData = Omit<TeamPlan, "source">;
// Who takes a task next, or null: it is done, or only a person can take it further.
function nextFor(plan: PlanData, s: TeamSession, receipts: Receipts, t: TeamTask): Pick<Attempt, "network" | "why"> | null {
  const mine = s.attempts.filter((a) => a.task === t.id);
  if (mine.some((a) => isRight(t, receiptOf(a, receipts), s.source))) return null;
  const ended = mine.filter((a) => a.status !== "INTERRUPTED" && a.status !== "RUNNING");
  if (!ended.length) return { network: t.network, why: mine.length ? "resumed" : "plan" };
  if (ended.some((a) => a.network === plan.reviewer)) return null;
  return { network: plan.reviewer, why: ended.some((a) => answerOf(t, receiptOf(a, receipts))) ? "review" : "reassigned" };
}

export type FactRow = { name: string; source: unknown; said: { task: string; network: string; execution_id: string; value: unknown }[]; status: "CONFIRMED" | "DISPUTED" | "MISSING" };
export type Discrepancy = { task: string; network: string; execution_id: string | null; problem: string; resolved: boolean };
export type Assessment = { status: "NOT_STARTED" | "VERIFIED" | "INCOMPLETE" | "OUT_OF_BUDGET" | "NEEDS_A_PERSON"; spent: number; done: string[]; facts: FactRow[]; discrepancies: Discrepancy[] };

// What the team's receipts show now. It reads nothing else, so anyone with the receipts gets the same.
export function assessTeam(plan: PlanData, s: TeamSession, receipts: Receipts): Assessment {
  const spent = spentCalls(s);
  const facts = new Map<string, FactRow>();
  const discrepancies: Discrepancy[] = [];
  const done: string[] = [];
  for (const t of plan.tasks) {
    const ended = s.attempts.filter((a) => a.task === t.id && a.status !== "RUNNING" && a.status !== "INTERRUPTED");
    const right = ended.find((a) => isRight(t, receiptOf(a, receipts), s.source));
    if (right) done.push(t.id);
    const standing = right ?? [...ended].reverse().find((a) => answerOf(t, receiptOf(a, receipts)));
    const answer = standing && answerOf(t, receiptOf(standing, receipts));
    for (const name of Object.keys(t.facts)) {
      const row = facts.get(name) ?? { name, source: s.source?.[name] ?? null, said: [], status: "MISSING" as const };
      if (answer) row.said.push({ task: t.id, network: standing.network, execution_id: standing.execution_id!, value: answer[name] });
      facts.set(name, row);
    }
    for (const a of ended) {
      const r = receiptOf(a, receipts);
      if (isRight(t, r, s.source)) continue;
      const said = answerOf(t, r);
      const wrong = Object.keys(said ?? {}).filter((n) => said![n] !== s.source?.[n]).map((n) => `${n} is ${JSON.stringify(said![n])}, the site's record says ${JSON.stringify(s.source?.[n])}`);
      const problem = !r ? "it left no valid receipt" : !said ? `it gave no usable answer (${[r.outcome.status, ...r.errors].join(", ")})` : wrong.join("; ") || "its own checks did not pass";
      discrepancies.push({ task: t.id, network: a.network, execution_id: a.execution_id, problem, resolved: !!right });
    }
  }
  for (const row of facts.values()) if (row.said.length) row.status = row.said.every((x) => x.value === row.source) ? "CONFIRMED" : "DISPUTED";
  const waiting = plan.tasks.some((t) => nextFor(plan, s, receipts, t));
  const status = !s.attempts.length ? "NOT_STARTED" : done.length === plan.tasks.length ? "VERIFIED" : !waiting ? "NEEDS_A_PERSON" : s.budget - spent < MIN_CALLS ? "OUT_OF_BUDGET" : "INCOMPLETE";
  return { status, spent, done, facts: [...facts.values()], discrepancies };
}

const checksOf = (t: TeamTask, source: Facts): { validators: Validator[]; oracles: Oracle[] } => ({
  validators: [
    { id: "fabric.team.facts", version: "1", run: (r) => (readFacts(t, r.payload?.text) ? { pass: true, reason: "exactly the facts the task asks for" } : { pass: false, reason: `expected one JSON object with ${Object.entries(t.facts).map(([n, k]) => `${n} (${k})`).join(", ")}` }) },
    executionCondition("fabric.team.used-site-data", (events) => events.some((e) => e.type === "operation" && e.data.kind === "site_action" && e.data.outcome === "confirmed"), "the agent read the site's data"),
    referentialIntegrity,
  ],
  oracles: [{
    id: "fabric.team.site-record", version: "1", type: "authoritative_source", methodology: "Fixed code reads each fact from the site's own actions, without a model, and compares it with the answer.",
    async examine(r) {
      const said = readFacts(t, r.payload?.text);
      if (!said) return { verdict: "inconclusive", evidence: ["the answer gives no facts to compare"] };
      const wrong = Object.keys(said).filter((n) => said[n] !== source[n]);
      return { verdict: wrong.length ? "refutes" : "confirms", evidence: Object.keys(said).map((n) => `${n}: the answer says ${JSON.stringify(said[n])}, the site's record ${JSON.stringify(source[n])}`) };
    },
  }],
});

// Start a session, or go on with one that stopped. Finished tasks are never run again.
// save: called after every change, one call at a time; a change that cannot be saved stops the team,
// so no model call is spent that the session does not know about.
// record: keeps one run (early, so an interrupted one is known, and at its end) and gives back its receipt, signed.
export async function runTeam(o: {
  plan: TeamPlan; session: TeamSession; receipts: Map<string, Receipt>; manifestUrl: string; registry: RuntimeRegistry; runtimeId: string; initiatingOrigin: string;
  credentials?: ExecuteHooks["credentials"]; fetch?: typeof fetch; signal?: AbortSignal; timeoutMs?: number; assign?: { task: string; network: string };
  save: (s: TeamSession) => Promise<unknown>; record: (run: LifecycleRun, task: TeamTask, network: string, ended: boolean) => Promise<Receipt | null>;
}): Promise<Assessment> {
  const { plan, session: s, receipts } = o;
  if (s.plan.id !== plan.id || s.plan.version !== plan.version) throw new Error("this session belongs to another version of the plan: start a new one");
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let tail: Promise<unknown> = Promise.resolve();
  const save = () => { const now = structuredClone(s); return (tail = tail.catch(() => {}).then(() => o.save(now))); };
  const close = (a: Attempt, status: string, used: number | null) => Object.assign(a, { status, used });

  // An attempt whose page closed: its receipt tells how it ended, and without one nobody knows.
  for (const a of s.attempts.filter((x) => x.status === "RUNNING")) {
    const r = receiptOf(a, receipts);
    if (r) close(a, r.outcome.status, modelCalls(r.events)); else close(a, "INTERRUPTED", null);
  }
  // The record is read again each time, from the module bytes just inspected: the site may have changed.
  const inspection = await inspectArtifact(o.manifestUrl, f);
  const actions = await loadVerifiedActions(inspection, f, o.signal);
  const source = await plan.source(async (name, args) => {
    const action = actions.get(`website_${name}`);
    if (!action) throw new Error(`the site has no action ${name}`);
    return action.execute(args, { signal: o.signal });
  });
  for (const t of plan.tasks) for (const [n, kind] of Object.entries(t.facts)) if (typeof source[n] !== kind || Number.isNaN(source[n])) throw new Error(`the site's record has no ${n}, so no answer could be checked`);
  s.source = source;
  await save();

  const attempt = async (t: TeamTask, who: Pick<Attempt, "network" | "why">, granted: number) => {
    const a: Attempt = { task: t.id, ...who, granted, used: null, status: "RUNNING", execution_id: null };
    s.attempts.push(a);
    await save();
    let known: Promise<unknown> | null = null;
    const run = await runLifecycle({
      manifestUrl: o.manifestUrl, network: a.network, input: t.prompt, registry: o.registry, runtimeId: o.runtimeId, initiatingOrigin: o.initiatingOrigin, fetch: f, signal: o.signal, timeoutMs: o.timeoutMs,
      maxModelCalls: granted, hooks: { credentials: o.credentials }, ...checksOf(t, source),
      onEvent: (x) => { if (known) return; a.execution_id = x.execution_id; known = Promise.all([o.record(x, t, a.network, false), save()]).catch(() => {}); },
    });
    await known;
    a.execution_id = run.execution_id;
    const receipt = await o.record(run, t, a.network, true);
    if (receipt) receipts.set(run.execution_id, receipt);
    // Stopped by a person: not the agent's failure, so its task is taken up again on resume.
    close(a, o.signal?.aborted && !isRight(t, receipt ?? undefined, source) ? "INTERRUPTED" : run.result?.status ?? "FAILED", modelCalls(run.log.events));
    await save();
  };

  let assigned = o.assign;
  while (!o.signal?.aborted) {
    const todo = assigned
      ? plan.tasks.filter((t) => t.id === assigned!.task).map((t) => ({ t, who: { network: assigned!.network, why: "person" as const } }))
      : plan.tasks.flatMap((t) => { const who = nextFor(plan, s, receipts, t); return who ? [{ t, who }] : []; });
    assigned = undefined;
    const left = s.budget - spentCalls(s);
    const now = todo.slice(0, Math.floor(left / MIN_CALLS));
    if (!now.length) break;
    // Set aside for each before any starts, so agents running at once can never spend more than is left.
    const share = Math.min(CALLS_PER_ATTEMPT, Math.floor(left / now.length));
    const ended = await Promise.allSettled(now.map(({ t, who }) => attempt(t, who, share)));
    const failed = ended.find((x) => x.status === "rejected");
    if (failed) throw (failed as PromiseRejectedResult).reason;
  }
  await tail;
  return assessTeam(plan, s, receipts);
}

export type TeamReport = { schema: "fabric.team-report/1"; plan: PlanData; session: TeamSession; assessment: Assessment; receipts: Receipt[]; report_hash: string; signature: Signature | null };

// The whole case in one file: the plan, every attempt, and the receipts it all rests on.
export async function buildTeamReport(plan: TeamPlan, s: TeamSession, receipts: Receipts, keys?: CryptoKeyPair): Promise<TeamReport> {
  const { source: _, ...data } = plan;
  const body = { schema: "fabric.team-report/1" as const, plan: data, session: structuredClone(s), assessment: assessTeam(plan, s, receipts), receipts: s.attempts.flatMap((a) => receiptOf(a, receipts) ?? []) };
  const report_hash = await sha256(canonicalJson(body));
  return { ...body, report_hash, signature: keys ? await signHash(report_hash, keys) : null };
}

// Trust nothing the report concludes: check every receipt and work the conclusions out again.
export async function verifyTeamReport(data: unknown, o: { trustedKeys?: string[] } = {}): Promise<ReceiptCheck> {
  const notes = ["A valid report shows that its conclusions follow from its receipts. The site's record in it is what its author read at the time."];
  const problems: string[] = [];
  let signer: ReceiptCheck["signer"] = null;
  try {
    const { report_hash, signature, ...body } = data as TeamReport;
    if (body.schema !== "fabric.team-report/1") throw new Error("schema");
    const { plan, session, assessment } = body;
    if ((await sha256(canonicalJson(body))) !== report_hash) problems.push("the report hash does not match its content");
    const receipts = new Map(body.receipts.map((r) => [r.execution_id, r]));
    if (receipts.size !== body.receipts.length) problems.push("two receipts name the same execution");
    for (const r of body.receipts) {
      const id = String(r.execution_id).slice(0, 8);
      problems.push(...(await verifyReceipt(r)).problems.map((p) => `receipt ${id}: ${p}`));
      const a = session.attempts.find((x) => x.execution_id === r.execution_id);
      const t = plan.tasks.find((x) => x.id === a?.task);
      if (!a || !t) { problems.push(`receipt ${id}: no attempt of the team names it`); continue; }
      if (r.requested.network !== a.network || r.requested.input_hash !== (await sha256(t.prompt))) problems.push(`receipt ${id}: it is for another agent or another task`);
      if (r.outcome.status !== a.status && a.status !== "INTERRUPTED") problems.push(`receipt ${id}: the report says ${a.status}, the receipt ${r.outcome.status}`);
      if (a.used !== modelCalls(r.events)) problems.push(`receipt ${id}: the report counts ${a.used} model calls, the receipt ${modelCalls(r.events)}`);
      if (r.signature?.key_id !== signature?.key_id) notes.push(`Receipt ${id} is not signed by the report's key.`);
    }
    if (canonicalJson(assessTeam(plan, session, receipts)) !== canonicalJson(assessment)) problems.push("the report's conclusions do not follow from its receipts");
    if (!signature) notes.push("Unsigned: its author cannot be checked.");
    else {
      const c = await checkSignature(report_hash, signature);
      if (!c.valid) problems.push(c.problem!);
      else if (!problems.length) {
        signer = { key_id: signature.key_id, trusted: o.trustedKeys ? o.trustedKeys.includes(signature.key_id) : null };
        notes.push(`Signed by key ${signature.key_id.slice(0, 19)}${signer.trusted ? ", which you trust" : ": who owns the key is not known here"}.`);
      }
    }
  } catch {
    problems.push("not a complete fabric.team-report/1 document");
  }
  return { valid: problems.length === 0, problems, notes, signer };
}
