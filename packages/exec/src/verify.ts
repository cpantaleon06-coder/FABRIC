// The result verification pipeline: six stages in order, each recorded on its own, with an
// explicit status model. A stage that cannot run says so; nothing is collapsed into one boolean.
import type { Envelope } from "./envelope.ts";
import { verifyChain, type ExecEvent } from "./evidence.ts";
import { checkProvenance, type SourceRecord } from "./provenance.ts";
import { validateResultShape, type ResultContract } from "./result.ts";
import { canTransition, type ExecutionStatus } from "./state.ts";
import { runOracles, runValidators, type Oracle, type OracleRecord, type ValidationRecord, type Validator, type VerifierLimits } from "./validators.ts";
import { sha256 } from "@fabric/core";

export const VERIFICATION_STATUSES = ["RECEIVED", "STRUCTURALLY_VALID", "EXECUTION_VALIDATED", "PROVENANCE_CHECKED", "DETERMINISTICALLY_VERIFIED", "INDEPENDENTLY_VERIFIED", "HUMAN_APPROVED", "PARTIALLY_VERIFIED", "VERIFICATION_FAILED", "VERIFICATION_UNAVAILABLE", "INCONCLUSIVE"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

const AFTER_DETERMINISTIC: VerificationStatus[] = ["INDEPENDENTLY_VERIFIED", "HUMAN_APPROVED", "PARTIALLY_VERIFIED", "INCONCLUSIVE", "VERIFICATION_FAILED"];
export const VERIFICATION_TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  RECEIVED: ["STRUCTURALLY_VALID", "VERIFICATION_FAILED"],
  STRUCTURALLY_VALID: ["EXECUTION_VALIDATED", "VERIFICATION_FAILED"],
  EXECUTION_VALIDATED: ["PROVENANCE_CHECKED", "VERIFICATION_FAILED"],
  PROVENANCE_CHECKED: ["DETERMINISTICALLY_VERIFIED", "PARTIALLY_VERIFIED", "VERIFICATION_FAILED", "VERIFICATION_UNAVAILABLE", "INCONCLUSIVE"],
  DETERMINISTICALLY_VERIFIED: AFTER_DETERMINISTIC,
  PARTIALLY_VERIFIED: ["INDEPENDENTLY_VERIFIED", "HUMAN_APPROVED", "INCONCLUSIVE", "VERIFICATION_FAILED"],
  VERIFICATION_UNAVAILABLE: ["INDEPENDENTLY_VERIFIED", "HUMAN_APPROVED", "INCONCLUSIVE", "VERIFICATION_FAILED"],
  INCONCLUSIVE: ["HUMAN_APPROVED"],
  INDEPENDENTLY_VERIFIED: ["HUMAN_APPROVED", "VERIFICATION_FAILED"],
  HUMAN_APPROVED: [],
  VERIFICATION_FAILED: [],
};

export type StageResult = { stage: string; ran: boolean; ok: boolean | null; detail: string[] };
export type ClaimLabel = "VERIFIED" | "PARTIALLY VERIFIED" | "UNVERIFIED" | "INCONCLUSIVE" | "FAILED";
export type ClaimStatus = { id: string; text: string; deterministic: "passed" | "failed" | "not checked"; independent: "confirmed" | "refuted" | "contested" | "agreement only" | "inconclusive" | "not available"; label: ClaimLabel };
export type HumanReview = { decision: "APPROVED" | "REJECTED" | "NEEDS_REVISION" | "NOT_REVIEWED"; reviewer: string | null; at: string | null; justification: string | null };

export type VerificationReport = {
  schema: "fabric.verification/1";
  execution_id: string;
  result_id: string;
  status: VerificationStatus; // the last status reached, including human review
  technical_status: VerificationStatus; // without human review
  path: VerificationStatus[];
  stages: StageResult[];
  provenance: SourceRecord[];
  validations: ValidationRecord[];
  oracles: OracleRecord[];
  claims: ClaimStatus[];
  human_review: HumanReview;
};

class Path {
  steps: VerificationStatus[] = ["RECEIVED"];
  get now() { return this.steps.at(-1)!; }
  to(s: VerificationStatus) {
    if (!VERIFICATION_TRANSITIONS[this.now].includes(s)) throw new Error(`illegal verification transition ${this.now} -> ${s}`);
    this.steps.push(s);
  }
}

// Stage 2: the recorded execution supports what the result says about it.
export async function validateExecution(result: ResultContract, envelope: Envelope, events: ExecEvent[]): Promise<string[]> {
  const p: string[] = [];
  if (!events.length) return ["no execution events: the execution cannot be shown to exist"];
  p.push(...(await verifyChain(events, result.execution_id)));
  if (envelope.execution_id !== result.execution_id) p.push("the envelope belongs to another execution");
  if (result.artifact.hash !== envelope.network_hash) p.push("the result names another network version than the envelope");
  if (result.runtime.id !== envelope.runtime.id || result.runtime.version !== envelope.runtime.version) p.push("the result names another runtime than the envelope");
  const env = events.find((e) => e.type === "envelope");
  if (!env || env.data.network_hash !== envelope.network_hash) p.push("the log does not record this envelope");
  const states = events.filter((e) => e.type === "state").map((e) => e.data.status as ExecutionStatus);
  let cur: ExecutionStatus = "NOT_STARTED";
  for (const s of states) { if (!canTransition(cur, s)) p.push(`prohibited transition ${cur} -> ${s}`); cur = s; }
  if (cur !== result.status) p.push(`the result says ${result.status} but the log ends in ${cur}`);
  const ops = events.filter((e) => e.type === "operation");
  if (result.status === "COMPLETED" && ops.some((e) => e.data.outcome === "pending")) p.push("an operation never finished");
  if (result.payload_hash !== (result.payload ? await sha256(result.payload.text) : null)) p.push("the payload hash does not match the payload");
  return p;
}

export async function verifyResult(o: { result: unknown; envelope: Envelope; events: ExecEvent[]; validators?: Validator[]; oracles?: Oracle[]; review?: HumanReview; fetch?: typeof fetch; limits?: VerifierLimits }): Promise<VerificationReport> {
  const path = new Path();
  const r = o.result as ResultContract;
  const stages: StageResult[] = [];
  const report: VerificationReport = {
    schema: "fabric.verification/1", execution_id: String(r?.execution_id ?? o.envelope.execution_id), result_id: String(r?.result_id ?? ""), status: "RECEIVED", technical_status: "RECEIVED",
    path: path.steps, stages, provenance: [], validations: [], oracles: [], claims: [], human_review: o.review ?? { decision: "NOT_REVIEWED", reviewer: null, at: null, justification: null },
  };
  const skip = (from: string[]) => from.forEach((stage) => stages.push({ stage, ran: false, ok: null, detail: ["not run: an earlier stage failed"] }));
  const finish = () => { report.status = path.now; report.technical_status = path.steps.filter((s) => s !== "HUMAN_APPROVED").at(-1)!; return report; };

  // 1. Structure
  const shapeOk = validateResultShape(o.result);
  stages.push({ stage: "structural", ran: true, ok: !!shapeOk, detail: shapeOk ? ["matches fabric.result/1"] : (validateResultShape.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) });
  if (!shapeOk) { path.to("VERIFICATION_FAILED"); skip(["execution", "provenance", "deterministic", "independent", "human"]); return finish(); }
  path.to("STRUCTURALLY_VALID");

  // 2. Execution
  const ex = await validateExecution(r, o.envelope, o.events);
  stages.push({ stage: "execution", ran: true, ok: ex.length === 0, detail: ex.length ? ex : ["the log supports the reported execution"] });
  if (ex.length) { path.to("VERIFICATION_FAILED"); skip(["provenance", "deterministic", "independent", "human"]); return finish(); }
  path.to("EXECUTION_VALIDATED");

  // 3. Provenance: recorded, not fatal; an unreachable source is never called confirmed.
  report.provenance = await checkProvenance(r, o.events, o.fetch, o.limits);
  stages.push({ stage: "provenance", ran: true, ok: report.provenance.every((s) => s.accessible !== false), detail: report.provenance.length ? report.provenance.map((s) => `${s.uri}: ${s.retrieval_status}`) : ["no sources"] });
  path.to("PROVENANCE_CHECKED");

  // 4. Deterministic
  report.validations = await runValidators(r, o.events, o.validators ?? [], o.limits);
  // 5. Independent
  report.oracles = await runOracles(r, o.oracles ?? [], o.limits);

  report.claims = r.claims.map((c) => {
    const vs = report.validations.filter((v) => v.claims.includes(c.id));
    const os = report.oracles.filter((x) => x.claims.includes(c.id));
    const deterministic = vs.some((v) => v.result === "FAIL") ? "failed" : vs.some((v) => v.result === "PASS") ? "passed" : "not checked";
    const real = os.filter((x) => x.counts_as_verification).map((x) => x.verdict);
    // Two independent verifiers that disagree are not settled by Fabric: a person decides.
    const independent = real.includes("refutes") ? (real.includes("confirms") ? "contested" : "refuted")
      : real.length && real.every((v) => v === "confirms") ? "confirmed"
      : real.length ? "inconclusive" : os.some((x) => x.verdict === "confirms") ? "agreement only" : "not available";
    const label: ClaimLabel = deterministic === "failed" || independent === "refuted" ? "FAILED"
      : independent === "inconclusive" || independent === "contested" ? "INCONCLUSIVE"
      : deterministic === "passed" && independent === "confirmed" ? "VERIFIED"
      : deterministic === "passed" || independent === "confirmed" ? "PARTIALLY VERIFIED" : "UNVERIFIED";
    return { id: c.id, text: c.text, deterministic, independent, label } as ClaimStatus;
  });
  const failedRun = report.validations.filter((v) => v.result === "FAIL" && v.claims.length === 0); // execution-level validators
  const det = report.claims.map((c) => c.deterministic);
  // As for the independent stage: ok only when every validator passed; a CANNOT CHECK gives no verdict, never a pass.
  const detOk = !report.validations.length ? null : report.validations.some((v) => v.result === "FAIL") ? false : report.validations.every((v) => v.result === "PASS") ? true : null;
  stages.push({ stage: "deterministic", ran: report.validations.length > 0, ok: detOk, detail: report.validations.length ? report.validations.map((v) => `${v.validator_id}@${v.version}: ${v.result} (${v.reason})`) : ["no validator configured"] });
  if (failedRun.length || det.includes("failed")) path.to("VERIFICATION_FAILED");
  else if (!report.validations.length || det.every((d) => d === "not checked")) path.to("VERIFICATION_UNAVAILABLE");
  else if (det.every((d) => d === "passed") && detOk === true) path.to("DETERMINISTICALLY_VERIFIED");
  else path.to("PARTIALLY_VERIFIED");

  // ok is true only when every claim is confirmed, false when one is refuted, and null (no verdict) otherwise.
  const ind = report.claims.map((c) => c.independent);
  const indOk = !report.oracles.length ? null : ind.includes("refuted") ? false : ind.length && ind.every((x) => x === "confirmed") ? true : null;
  stages.push({ stage: "independent", ran: report.oracles.length > 0, ok: indOk, detail: report.oracles.length ? [...report.oracles.map((x) => `${x.oracle_id} (${x.type}): ${x.verdict}${x.counts_as_verification ? "" : ", agreement only, not proof"}`), ...report.claims.filter((c) => c.independent !== "confirmed").map((c) => `claim ${c.id}: ${c.independent}`)] : ["independent verification was not performed: no oracle configured"] });
  if (path.now !== "VERIFICATION_FAILED") {
    if (ind.includes("refuted")) path.to("VERIFICATION_FAILED");
    else if (ind.includes("inconclusive") || ind.includes("contested")) path.to("INCONCLUSIVE");
    else if (report.claims.length && report.claims.every((c) => c.independent === "confirmed")) path.to("INDEPENDENTLY_VERIFIED");
  }

  // 6. Human review: recorded apart from technical verification.
  const h = report.human_review;
  stages.push({ stage: "human", ran: h.decision !== "NOT_REVIEWED", ok: h.decision === "NOT_REVIEWED" ? null : h.decision === "APPROVED", detail: [h.decision === "NOT_REVIEWED" ? "not reviewed" : `${h.decision} by ${h.reviewer ?? "unknown reviewer"}: ${h.justification ?? ""}`] });
  if (h.decision === "APPROVED" && VERIFICATION_TRANSITIONS[path.now].includes("HUMAN_APPROVED")) path.to("HUMAN_APPROVED");
  return finish();
}
