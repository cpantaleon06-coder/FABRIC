/** @module @fabric/core */
// Fabric core: the work capsule, its seal and its checks. Runs in the browser and in Node.
//
// A capsule records the result of a check on the author's setup. A receiver can test that claim
// three ways, from cheapest to strongest:
//   1. verifyCapsule: the capsule is well formed and unchanged since it was written;
//   2. regrade: the check's fixed code, applied here to the author's own output, gives the
//      verdict the author claims (no model, no cost);
//   3. a re-run on the receiver's own setup (runExamOnEngine), which yields a child capsule
//      whose parent is the author's capsule.
import Ajv from "ajv";
import schema from "./capsule.schema.json" with { type: "json" };
import { EXAMS, type Exam, type Grade, type Verdict } from "./exams.ts";
import type { ExamRun } from "./run.ts";

export * from "./exams.ts";
export * from "./run.ts";
export * from "./team.ts";
export * from "./passport.ts";
export * from "./ledger.ts";

export type Sha256 = string; // "sha256:" + 64 hex digits

export type Capsule = {
  capsule_version: 1;
  id: string;
  created_at: string;
  digest: Sha256;
  parent?: Sha256;
  author?: { name?: string; agent?: string };
  claim: string;
  output: { text?: string; files?: { path: string; sha256: Sha256 }[] };
  evidence: { kind: "log" | "url" | "file" | "quote"; ref: string; sha256?: Sha256 }[];
  check: { kind: "exam"; exam_id: string; exam_digest: Sha256; network_url: string } | { kind: "command"; command: string; expect_exit_code?: number };
  setup: {
    model: string;
    provider?: string;
    tools: string[];
    limits: { max_steps?: number; max_tokens?: number; timeout_ms?: number };
    agent_fingerprint: Sha256;
    network_digest?: Sha256;
  };
  cost: { usd: number | null; prompt_tokens?: number | null; completion_tokens?: number | null };
  result: Grade;
};
export type UnsealedCapsule = Omit<Capsule, "digest">;

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const ajv = new Ajv({ allErrors: true, formats: { "date-time": (s: string) => DATE_TIME.test(s) && !Number.isNaN(Date.parse(s)) } });
const validate = ajv.compile(schema);

// An imported capsule is untrusted input: check it against the schema before using any field.
export function validateCapsule(data: unknown): { ok: true; capsule: Capsule } | { ok: false; errors: string[] } {
  if (validate(data)) return { ok: true, capsule: data as Capsule };
  return { ok: false, errors: (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) };
}

// JSON with sorted object keys, so equal values hash the same whatever their key order.
export function canonicalJson(value: unknown): string {
  let out = "";
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) out += (i ? "," : "") + (canonicalJson(value[i]) ?? "");
    return `[${out}]`;
  }
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    for (const k of Object.keys(o).sort()) if (o[k] !== undefined) out += `${out ? "," : ""}${JSON.stringify(k)}:${canonicalJson(o[k])}`;
    return `{${out}}`;
  }
  return JSON.stringify(value);
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
export async function sha256(text: string): Promise<Sha256> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let hex = "sha256:";
  for (const b of new Uint8Array(digest)) hex += HEX[b];
  return hex as Sha256;
}

// The agent fingerprint: a hash of what decides how the agent behaves. Tool order does not
// matter. For a command check, "network" is what the command runs, such as { command }.
export function agentFingerprint(setup: { network: unknown; model: string; tools: string[]; limits: Capsule["setup"]["limits"] }): Promise<Sha256> {
  return sha256(canonicalJson({ ...setup, tools: [...setup.tools].sort() }));
}

export const networkDigest = (network: unknown) => sha256(canonicalJson(network));
export const examDigest = (exam: Exam) => sha256(canonicalJson({ id: exam.id, version: exam.version, prompt: exam.prompt }));

// Every tool an agent of the network may call, sorted: part of the setup, not of one run.
export const networkTools = (network: any): string[] =>
  [...new Set<string>((network?.tools ?? []).flatMap((t: any) => (Array.isArray(t.tools) ? t.tools : [])))].sort();

export async function sealCapsule(capsule: UnsealedCapsule): Promise<Capsule> {
  const { digest: _old, ...rest } = capsule as Capsule;
  return { ...rest, digest: await sha256(canonicalJson(rest)) } as Capsule;
}

export type Verified =
  | { ok: true; capsule: Capsule; intact: boolean }
  | { ok: false; errors: string[] };

// intact is false when the content no longer matches its digest: it changed after it was written.
export async function verifyCapsule(data: unknown): Promise<Verified> {
  const v = validateCapsule(data);
  if (!v.ok) return v;
  const { digest, ...rest } = v.capsule;
  return { ok: true, capsule: v.capsule, intact: digest === (await sha256(canonicalJson(rest))) };
}

const cannot = (reason: string): Grade => ({ verdict: "CANNOT CHECK", reason });

// The exam a capsule names, if this code has the same version of it.
export async function examFor(capsule: Capsule): Promise<{ exam: Exam } | { exam: null; reason: string }> {
  if (capsule.check.kind !== "exam") return { exam: null, reason: "this check runs a command: run it where code can run (pnpm capsule rerun)" };
  const { exam_id, exam_digest } = capsule.check;
  const exam = EXAMS.find((e) => e.id === exam_id);
  if (!exam) return { exam: null, reason: `this site has no exam ${exam_id}` };
  if ((await examDigest(exam)) !== exam_digest) return { exam: null, reason: `this site has another version of exam ${exam_id}` };
  return { exam };
}

// Apply the check's fixed code to the author's own output. No model is involved.
export async function regrade(capsule: Capsule): Promise<Grade> {
  const found = await examFor(capsule);
  if (!found.exam) return cannot(found.reason);
  if (capsule.output.text == null) return cannot("the capsule holds no output to grade");
  return found.exam.grade(capsule.output.text);
}

export type ExamSetup = {
  network: any; // the parsed network file
  networkUrl: string; // the folder that holds agent-manifest.json, then the network name
  model: string;
  provider?: string;
  author?: Capsule["author"];
  parent?: Sha256;
  costUsd?: number | null;
  claim?: string; // replaces the default claim, such as for a repair
};

// A sealed capsule for one exam run. The claim says what was run, never more than the result.
export async function capsuleFromExamRun(exam: Exam, run: ExamRun, setup: ExamSetup): Promise<Capsule> {
  const tools = networkTools(setup.network);
  const limits = setup.network?.max_steps ? { max_steps: setup.network.max_steps } : {};
  const name = setup.networkUrl.replace(/\/+$/, "").split("/").pop();
  const answer = run.answer ?? undefined;
  return sealCapsule({
    capsule_version: 1,
    id: `${exam.id}-${setup.model}-${run.started_at}`.replace(/[^A-Za-z0-9._-]+/g, "-"),
    created_at: new Date().toISOString(),
    ...(setup.parent ? { parent: setup.parent } : {}),
    ...(setup.author ? { author: setup.author } : {}),
    claim: setup.claim ?? `${name} on ${setup.model}, exam ${exam.id} (${exam.title}). Result: ${run.verdict}.`,
    // No answer means no text: regrading then says CANNOT CHECK, as the run did. An empty "" would grade FAIL.
    output: answer == null ? { files: [] } : { text: answer },
    evidence: [
      { kind: "log", ref: `${run.model_calls} model calls; tools called: ${run.tool_calls.join(", ") || "none"}`, sha256: await sha256(canonicalJson(run)) },
      ...run.trace_errors.map((e) => ({ kind: "quote" as const, ref: e })),
    ],
    check: { kind: "exam", exam_id: exam.id, exam_digest: await examDigest(exam), network_url: setup.networkUrl },
    setup: {
      model: setup.model,
      ...(setup.provider ? { provider: setup.provider } : {}),
      tools,
      limits,
      agent_fingerprint: await agentFingerprint({ network: setup.network, model: setup.model, tools, limits }),
      network_digest: await networkDigest(setup.network),
    },
    cost: { usd: setup.costUsd ?? null, prompt_tokens: run.prompt_tokens, completion_tokens: run.completion_tokens },
    result: { verdict: run.verdict, reason: run.reason },
  });
}

export type Comparison = { sameNetwork: boolean | null; sameModel: boolean; sameFingerprint: boolean; agree: boolean | null };

// How a re-run relates to the capsule it re-runs. agree is null when either side could not check.
export function compareRuns(author: Capsule, mine: Capsule): Comparison {
  const a = author.result.verdict;
  const b = mine.result.verdict;
  return {
    sameNetwork: author.setup.network_digest && mine.setup.network_digest ? author.setup.network_digest === mine.setup.network_digest : null,
    sameModel: author.setup.model === mine.setup.model,
    sameFingerprint: author.setup.agent_fingerprint === mine.setup.agent_fingerprint,
    agree: a === "CANNOT CHECK" || b === "CANNOT CHECK" ? null : a === b,
  };
}

export type { Exam, Grade, Verdict, ExamRun };
