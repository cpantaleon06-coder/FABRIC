// Deterministic validators and independent oracles. Both are plugins: an id, a version and a
// function. A validator's verdict comes from code; an oracle examines the result apart from the
// producing agent. Another model agreeing is recorded as agreement, never as proof.
import Ajv from "ajv";
import type { Exam } from "@fabric/core";
import type { ExecEvent } from "./evidence.ts";
import { LIMITS, pooled, withDeadline } from "./limits.ts";
import type { ResultContract } from "./result.ts";

export type Check = { pass: boolean | null; reason: string }; // null: the validator cannot decide
// provider: verifiers that name the same one run one at a time, in order, so its rate limit holds.
// signal: aborted when Fabric stops waiting, at the deadline or when the run is cancelled.
export type Validator = { id: string; version: string; claims?: string[]; provider?: string; run(result: ResultContract, ctx: { events: ExecEvent[]; signal?: AbortSignal }): Check | Promise<Check> };
export type ValidationRecord = { validator_id: string; version: string; input_ref: string | null; claims: string[]; result: "PASS" | "FAIL" | "CANNOT CHECK"; reason: string; timestamp: string };

export type OracleType = "code" | "authoritative_source" | "agent" | "human" | "domain";
export type Oracle = { id: string; version: string; type: OracleType; methodology: string; claims?: string[]; provider?: string; examine(result: ResultContract, ctx?: { signal?: AbortSignal }): Promise<{ verdict: "confirms" | "refutes" | "inconclusive"; evidence: string[] }> };
export type OracleRecord = { oracle_id: string; version: string; type: OracleType; methodology: string; claims: string[]; verdict: "confirms" | "refutes" | "inconclusive" | "failed"; counts_as_verification: boolean; evidence: string[]; timestamp: string };

// How verifiers are run: how many at once, how long each may take, and what cancels them all.
export type VerifierLimits = { concurrency?: number; timeoutMs?: number; signal?: AbortSignal };

// Verifiers are independent, so they run a few at a time. Each one's failure is its own record, and
// the records keep the order the verifiers were given in, whichever answers first.
async function runEach<V extends { provider?: string }, R>(verifiers: V[], concurrency: number, one: (v: V) => Promise<R>): Promise<R[]> {
  const lines = new Map<string | number, number[]>();
  verifiers.forEach((v, i) => { const k = v.provider ?? i; lines.set(k, [...(lines.get(k) ?? []), i]); });
  const out: R[] = new Array(verifiers.length);
  await pooled([...lines.values()], concurrency, async (line) => { for (const i of line) out[i] = await one(verifiers[i]); });
  return out;
}

export async function runValidators(result: ResultContract, events: ExecEvent[], validators: Validator[], o: VerifierLimits = {}): Promise<ValidationRecord[]> {
  return runEach(validators, o.concurrency ?? LIMITS.at_once, async (v) => {
    let c: Check;
    try { c = await withDeadline(async (signal) => v.run(result, { events, signal }), o.timeoutMs, o.signal); } catch (err: any) { c = { pass: null, reason: `validator error: ${err?.message ?? err}` }; }
    return { validator_id: v.id, version: v.version, input_ref: result.payload_hash, claims: v.claims ?? result.claims.map((x) => x.id), result: c.pass === true ? "PASS" : c.pass === false ? "FAIL" : "CANNOT CHECK", reason: c.reason, timestamp: new Date().toISOString() };
  });
}

export async function runOracles(result: ResultContract, oracles: Oracle[], limits: VerifierLimits = {}): Promise<OracleRecord[]> {
  return runEach(oracles, limits.concurrency ?? LIMITS.at_once, async (o) => {
    let verdict: OracleRecord["verdict"] = "failed";
    let evidence: string[] = [];
    // A person may take as long as they need; anything else has a deadline.
    const ms = o.type === "human" ? 2 ** 31 - 1 : limits.timeoutMs;
    try { ({ verdict, evidence } = await withDeadline(async (signal) => o.examine(result, { signal }), ms, limits.signal)); } catch (err: any) { evidence = [`oracle error: ${err?.message ?? err}`]; }
    return { oracle_id: o.id, version: o.version, type: o.type, methodology: o.methodology, claims: o.claims ?? result.claims.map((x) => x.id), verdict, counts_as_verification: o.type !== "agent", evidence, timestamp: new Date().toISOString() };
  });
}

// Built-in validators.
const text = (r: ResultContract) => r.payload?.text ?? null;
const at = (obj: any, path: string) => path.split(".").reduce((x, k) => (x == null ? x : x[k]), obj);
const parseJsonPayload = (r: ResultContract) => { try { return JSON.parse(text(r) ?? ""); } catch { return undefined; } };

export const jsonSchemaValidator = (id: string, schema: object, claims?: string[]): Validator => {
  const check = new Ajv({ allErrors: true, strict: false }).compile(schema);
  return { id, version: "1", claims, run: (r) => { const data = parseJsonPayload(r); if (data === undefined) return { pass: false, reason: "the payload is not JSON" }; return check(data) ? { pass: true, reason: "matches the schema" } : { pass: false, reason: (check.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ") }; } };
};
export const requiredFields = (id: string, fields: string[], claims?: string[]): Validator => ({
  id, version: "1", claims, run: (r) => { const d = parseJsonPayload(r); if (d === undefined) return { pass: false, reason: "the payload is not JSON" }; const miss = fields.filter((f) => at(d, f) == null); return miss.length ? { pass: false, reason: `missing ${miss.join(", ")}` } : { pass: true, reason: "all required fields present" }; },
});
export const numericRange = (id: string, path: string, min: number, max: number, claims?: string[]): Validator => ({
  id, version: "1", claims, run: (r) => { const v = at(parseJsonPayload(r), path); return typeof v !== "number" ? { pass: null, reason: `${path} is not a number` } : v >= min && v <= max ? { pass: true, reason: `${path}=${v} within [${min}, ${max}]` } : { pass: false, reason: `${path}=${v} outside [${min}, ${max}]` }; },
});
// A mathematical invariant or cross-field rule over the parsed payload.
export const invariant = (id: string, rule: (data: any) => boolean, describe: string, claims?: string[]): Validator => ({
  id, version: "1", claims, run: (r) => { const d = parseJsonPayload(r); if (d === undefined) return { pass: null, reason: "the payload is not JSON" }; return rule(d) ? { pass: true, reason: describe } : { pass: false, reason: `violated: ${describe}` }; },
});
// Every evidence reference in the result names an event in this execution's log.
export const referentialIntegrity: Validator = {
  id: "fabric.referential-integrity", version: "1", claims: [],
  run: (r, { events }) => { const hashes = new Set(events.map((e) => e.hash)); const bad = r.evidence.filter((h) => !hashes.has(h)); return bad.length ? { pass: false, reason: `${bad.length} evidence references name no event` } : { pass: true, reason: "every evidence reference names an event" }; },
};
// A condition on the execution itself, such as "a site tool was called".
export const executionCondition = (id: string, rule: (events: ExecEvent[]) => boolean, describe: string): Validator => ({
  id, version: "1", claims: [], run: (_r, { events }) => (rule(events) ? { pass: true, reason: describe } : { pass: false, reason: `not met: ${describe}` }),
});
// A Fabric exam's fixed grading code, as a domain assertion.
export const examValidator = (exam: Exam, claims?: string[]): Validator => ({
  id: `fabric.exam.${exam.id}`, version: String(exam.version), claims,
  run: (r) => { const t = text(r); if (t == null) return { pass: null, reason: "no payload" }; const g = exam.grade(t); return { pass: g.verdict === "PASS" ? true : g.verdict === "FAIL" ? false : null, reason: g.reason }; },
});
