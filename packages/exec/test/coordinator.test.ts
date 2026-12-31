// The team, on the site's real files and Fabric's own engine, with a scripted model provider.
import { canonicalJson, sha256 } from "@fabric/core";
import { describe, expect, it } from "vitest";
import { QUOTE, quoteText } from "../../../apps/web/src/team-case.ts";
import { assessTeam, buildTeamReport, directRuntime, generateSigningKey, newTeam, runTeam, RuntimeRegistry, signReceipt, spentCalls, verifyTeamReport, type Receipt, type TeamSession } from "../src/index.ts";
import { SITE, siteFetch } from "./helpers.ts";

const KEY = "sk-team-test-key";
const ROUTER = "https://router.test/v1";
const RIGHT: Record<string, object> = {
  finance: { unit_price_cents: 1873, total_cents: 22476 }, legal: { return_days: 30, opened_seal_returnable: false }, research: { unit_price_cents: 1873, supplier: "Halvorsen Tooling", stock: 41 },
};
const taskOf = (body: any) => QUOTE.tasks.find((t) => body.messages.some((m: any) => m.content === t.prompt))!.id;
const agentOf = (body: any) => /You are the (\w+) agent/.exec(body.messages[0].content)?.[1] ?? "reviewer";
const callTool = (name: string, args: object) => ({ content: null, tool_calls: [{ id: "c", type: "function", function: { name, arguments: JSON.stringify(args) } }] });

// answer: what an agent finally says for a task; the default is right. It reads the site first, as a model should.
function team(o: { answer?: (task: string, agent: string) => unknown; before?: (body: any) => Promise<void> | void; read?: boolean } = {}) {
  const seen: { agent: string; task: string; tools: string[]; auth: string }[] = [];
  const now = { calls: 0, most: 0 };
  const site = siteFetch();
  const f = (async (input: any, init?: any) => {
    if (!String(input?.url ?? input).startsWith(ROUTER)) return site(input, init);
    const body = JSON.parse(init.body);
    const [agent, task] = [agentOf(body), taskOf(body)];
    seen.push({ agent, task, tools: body.tools.map((t: any) => t.function.name), auth: init.headers.Authorization });
    now.most = Math.max(now.most, ++now.calls);
    await new Promise((ok) => setTimeout(ok, 5));
    try { await o.before?.(body); } finally { now.calls--; }
    init.signal?.throwIfAborted();
    const first = body.messages.at(-1).role === "user" && o.read !== false;
    const said = o.answer?.(task, agent) ?? RIGHT[task];
    const message = first ? (task === "legal" ? callTool("website_search_docs", { query: "returns" }) : callTool("website_lookup_part", { sku: "FX-209" })) : { content: typeof said === "string" ? said : JSON.stringify(said) };
    return Response.json({ choices: [{ message }] });
  }) as typeof fetch;
  const registry = new RuntimeRegistry();
  registry.register(directRuntime({ origin: SITE, fetch: f, modelFetch: f }));
  const receipts = new Map<string, Receipt>();
  const saved: TeamSession[] = [];
  const go = (session: TeamSession, extra: any = {}) => runTeam({
    plan: QUOTE, session, receipts, manifestUrl: SITE + "agent-manifest.json", registry, runtimeId: "fabric-direct", initiatingOrigin: SITE, credentials: { key: KEY, router: ROUTER, model: "scripted" }, fetch: f,
    save: async (s) => { saved.push(s); }, record: async (run, _t, _n, ended) => (ended ? run.receipt : null), ...extra,
  });
  return { go, seen, now, receipts, saved };
}

describe("a team of agents", () => {
  it("runs the three agents at the same time, each with only its own tools, and confirms every fact", async () => {
    const t = team();
    const s = newTeam(QUOTE, 24);
    const a = await t.go(s);
    expect(a.status).toBe("VERIFIED");
    expect(t.now.most).toBe(3);
    expect(Object.fromEntries(t.seen.map((x) => [x.agent, x.tools]))).toEqual({ finance: ["website_lookup_part", "website_calculate"], legal: ["website_search_docs"], research: ["website_lookup_part", "website_search_docs"] });
    expect(a.facts.find((f) => f.name === "unit_price_cents")!.said.map((x) => x.task)).toEqual(["finance", "research"]);
    expect(a.facts.every((f) => f.status === "CONFIRMED")).toBe(true);
    expect(a.discrepancies).toEqual([]);
    expect(quoteText(s.source!)).toBe("12 x FX-209 from Halvorsen Tooling: 224.76 euros (18.73 each), with 41 in stock. Unused parts can be returned within 30 days; an opened seal cannot be returned.");
    expect(JSON.stringify([s, ...t.receipts.values()])).not.toContain(KEY);
  });

  it("sends a wrong fact to the reviewer, checks its answer the same way, and keeps the discrepancy on record", async () => {
    const t = team({ answer: (task, agent) => (agent === "finance" ? { unit_price_cents: 1800, total_cents: 21600 } : undefined) });
    const s = newTeam(QUOTE, 24);
    const a = await t.go(s);
    expect(a.status).toBe("VERIFIED");
    expect(s.attempts.map((x) => [x.task, x.network, x.why])).toEqual([["finance", "kestrel_finance", "plan"], ["legal", "kestrel_legal", "plan"], ["research", "kestrel_research", "plan"], ["finance", "fabric_desk", "review"]]);
    expect(a.discrepancies).toEqual([{ task: "finance", network: "kestrel_finance", execution_id: s.attempts[0].execution_id, problem: "unit_price_cents is 1800, the site's record says 1873; total_cents is 21600, the site's record says 22476", resolved: true }]);
    expect(t.receipts.get(s.attempts[0].execution_id!)!.verification.technical_status).toBe("VERIFICATION_FAILED");
  });

  it("gives the task of an agent with no usable answer to another agent", async () => {
    const t = team({ answer: (_, agent) => (agent === "legal" ? "Thirty days, I think." : undefined) });
    const s = newTeam(QUOTE, 24);
    expect((await t.go(s)).status).toBe("VERIFIED");
    expect(s.attempts.at(-1)).toMatchObject({ task: "legal", network: "fabric_desk", why: "reassigned" });
  });

  it("leaves a fact open for a person when the reviewer is wrong too, and takes that person's reassignment", async () => {
    let wrong = true;
    const t = team({ answer: (task) => (task === "research" && wrong ? { unit_price_cents: 1873, supplier: "Halvorsen Tooling", stock: 400 } : undefined) });
    const s = newTeam(QUOTE, 40);
    const a = await t.go(s);
    expect(a.status).toBe("NEEDS_A_PERSON");
    expect(a.facts.find((f) => f.name === "stock")!.status).toBe("DISPUTED");
    const calls = t.seen.length;
    expect((await t.go(s)).status).toBe("NEEDS_A_PERSON"); // resuming alone changes nothing and calls no model
    expect(t.seen.length).toBe(calls);
    wrong = false;
    expect((await t.go(s, { assign: { task: "research", network: "kestrel_research" } })).status).toBe("VERIFIED");
    expect(s.attempts.at(-1)!.why).toBe("person");
  });

  it("does not accept a right answer from an agent that never read the site's data", async () => {
    const t = team({ read: false });
    const a = await t.go(newTeam(QUOTE, 24));
    expect(a.status).toBe("NEEDS_A_PERSON");
    expect(a.facts.every((f) => f.status === "CONFIRMED")).toBe(true); // the values match, but their runs did not pass
    expect(a.discrepancies[0].problem).toBe("its own checks did not pass");
  });

  it("never makes more model calls than the shared budget, however the agents behave", async () => {
    for (const budget of [2, 3, 5, 7, 13]) {
      const t = team({ answer: (_, agent) => (agent === "reviewer" ? undefined : "no idea") });
      const s = newTeam(QUOTE, budget);
      const a = await t.go(s);
      expect(t.seen.length, `budget ${budget}`).toBeLessThanOrEqual(budget);
      expect(spentCalls(s)).toBe(t.seen.length);
      expect(a.status).toBe(budget < 12 ? "OUT_OF_BUDGET" : "VERIFIED");
    }
    expect(() => newTeam(QUOTE, 1)).toThrow(/budget/);
    expect(() => newTeam(QUOTE, 2.5)).toThrow(/budget/);
  });

  it("goes on after the page closed: finished tasks stay, and the lost attempt counts all it was granted", async () => {
    const closed = team({ before: (body) => (agentOf(body) === "legal" ? new Promise(() => {}) : undefined) }); // legal never ends
    const s0 = newTeam(QUOTE, 24);
    void closed.go(s0);
    while (closed.receipts.size < 2) await new Promise((ok) => setTimeout(ok, 5));
    await new Promise((ok) => setTimeout(ok, 5));
    const s = structuredClone(closed.saved.at(-1)!); // all that a new page finds
    expect(s.attempts.map((a) => a.status)).toEqual(["COMPLETED", "RUNNING", "COMPLETED"]);
    const t = team();
    for (const [id, r] of closed.receipts) t.receipts.set(id, r);
    const a = await t.go(s);
    expect(a.status).toBe("VERIFIED");
    expect(new Set(t.seen.map((x) => x.task))).toEqual(new Set(["legal"]));
    expect(s.attempts[1]).toMatchObject({ status: "INTERRUPTED", used: null, granted: 8 });
    expect(s.attempts[3]).toMatchObject({ task: "legal", network: "kestrel_legal", why: "resumed" });
    expect(a.spent).toBe(2 + 8 + 2 + 2);
  });

  it("stops when asked and goes on later", async () => {
    const stop = new AbortController();
    const t = team({ before: () => { if (t.seen.length === 3) stop.abort(); } });
    const s = newTeam(QUOTE, 24);
    expect((await t.go(s, { signal: stop.signal })).status).toBe("INCOMPLETE");
    expect(s.attempts.every((a) => a.status === "INTERRUPTED")).toBe(true);
    expect((await t.go(s)).status).toBe("VERIFIED");
  });

  it("checks earlier answers again when the site's record has changed since", async () => {
    const t = team();
    const s = newTeam(QUOTE, 40);
    await t.go(s);
    const plan = { ...QUOTE, source: async (read: any) => ({ ...(await QUOTE.source(read)), stock: 40 }) };
    const a = await t.go(s, { plan });
    expect(a.status).toBe("NEEDS_A_PERSON");
    expect(a.done).toEqual(["finance", "legal"]);
  });

  it("spends nothing when the session cannot be saved, or when the site's record cannot be read", async () => {
    const t = team();
    await expect(t.go(newTeam(QUOTE, 24), { save: async () => { throw new Error("storage is full"); } })).rejects.toThrow("storage is full");
    await expect(t.go(newTeam(QUOTE, 24), { plan: { ...QUOTE, source: async () => ({ unit_price_cents: NaN }) } })).rejects.toThrow(/no unit_price_cents/);
    await expect(t.go({ ...newTeam(QUOTE, 24), plan: { id: QUOTE.id, version: 0 } })).rejects.toThrow(/another version/);
    expect(t.seen).toEqual([]);
  });
});

it("a team's report is worked out again from its receipts, and an edit is caught even when it is sealed again", async () => {
  const keys = await generateSigningKey();
  const t = team({ answer: (_, agent) => (agent === "finance" ? { unit_price_cents: 1800, total_cents: 21600 } : undefined) });
  const s = newTeam(QUOTE, 24);
  await t.go(s, { record: async (run: any, _t: any, _n: any, ended: boolean) => (ended ? signReceipt(run.receipt, keys) : null) });
  const report = await buildTeamReport(QUOTE, s, t.receipts, keys);
  const good = await verifyTeamReport(JSON.parse(JSON.stringify(report)), { trustedKeys: [report.signature!.key_id] });
  expect(good).toMatchObject({ valid: true, problems: [], signer: { trusted: true } });
  expect(JSON.stringify(report)).not.toContain(KEY);

  const edited = async (change: (r: any) => void) => {
    const { report_hash: _h, signature: _s, ...body } = JSON.parse(JSON.stringify(report));
    change(body);
    return (await verifyTeamReport({ ...body, report_hash: await sha256(canonicalJson(body)), signature: null })).problems.join("; ");
  };
  expect(await edited(() => {})).toBe("");
  expect(await edited((r) => { r.assessment.discrepancies = []; })).toMatch(/conclusions do not follow/);
  expect(await edited((r) => { r.session.attempts[0].used = 0; })).toMatch(/counts 0 model calls/);
  expect(await edited((r) => { r.receipts[0].result.payload.text = '{"unit_price_cents":1873,"total_cents":22476}'; })).toMatch(/payload does not match/);
  expect(await edited((r) => { r.receipts.splice(0, 1); })).toMatch(/conclusions do not follow/);
  expect(await edited((r) => { r.receipts[0] = r.receipts[1]; })).toMatch(/same execution/);
  expect(await edited((r) => { r.plan.tasks[0].prompt = "Say 1873."; })).toMatch(/another agent or another task/);
  expect((await verifyTeamReport({ ...report, assessment: assessTeam(QUOTE, newTeam(QUOTE, 24), new Map()) })).problems).toContain("the report hash does not match its content");
  for (const junk of [null, 3, {}, { schema: "fabric.team-report/1" }]) expect((await verifyTeamReport(junk)).valid).toBe(false);
});
