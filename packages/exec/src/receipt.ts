// The execution receipt: what was asked, what ran, on which versions, what came out, which checks
// passed and which could not run. verifyReceipt checks the record's consistency. A valid receipt
// is not proof that the result is true. A signature shows which key issued it (signing.ts).
import { canonicalJson, sha256 } from "@fabric/core";
import type { Envelope } from "./envelope.ts";
import { lastStatus, verifyChain, type ExecEvent } from "./evidence.ts";
import type { ResultContract } from "./result.ts";
import type { VerificationReport } from "./verify.ts";
import { checkSignature, signHash, type Signature } from "./signing.ts";

export type { Signature };
export type Receipt = {
  schema: "fabric.receipt/1";
  execution_id: string;
  requested: { manifest_url: string; network: string; input_hash: string; initiating_origin: string };
  executed: { network: string; version: string; network_hash: string; artifact_hash: string; runtime: { id: string; version: string } };
  outcome: { status: string; partial: boolean; result_id: string; payload_hash: string | null };
  verification: { status: string; technical_status: string; passed: string[]; not_available: string[]; failed: string[]; claims: { id: string; label: string }[]; human_review: string };
  errors: string[];
  uncertain: string[];
  envelope: Envelope;
  result: ResultContract;
  events: ExecEvent[];
  chain_head: string | null;
  signature: Signature | null; // null: unsigned
  receipt_hash: string;
};

const hashBody = (r: Omit<Receipt, "receipt_hash" | "signature">) => sha256(canonicalJson(r));

// The receipt keeps the events there were: what the log adds later belongs to another receipt.
export async function buildReceipt(o: { envelope: Envelope; input: string; result: ResultContract; events: ExecEvent[]; report: VerificationReport }): Promise<Receipt> {
  const { envelope: env, result, report } = o;
  const uncertain: string[] = [];
  for (const c of report.claims) if (c.label !== "VERIFIED") uncertain.push(`claim ${c.id} is ${c.label}`);
  if (!report.oracles.length) uncertain.push("no independent verification was performed");
  if (report.human_review.decision === "NOT_REVIEWED") uncertain.push("no person reviewed the result");
  for (const s of report.provenance) if (!s.inspected) uncertain.push(`source ${s.uri} could not be inspected`);
  if (result.status === "OUTCOME_UNKNOWN") uncertain.push("the execution's outcome is unknown");
  const body = {
    schema: "fabric.receipt/1" as const, execution_id: env.execution_id,
    requested: { manifest_url: env.network.manifest_url, network: env.network.name, input_hash: await sha256(o.input), initiating_origin: env.initiating_origin },
    executed: { network: result.agent.network, version: result.artifact.version, network_hash: result.artifact.hash, artifact_hash: env.artifact_hash, runtime: result.runtime },
    outcome: { status: result.status, partial: result.status === "PARTIALLY_COMPLETED", result_id: result.result_id, payload_hash: result.payload_hash },
    verification: {
      status: report.status, technical_status: report.technical_status,
      passed: report.stages.filter((s) => s.ran && s.ok === true).map((s) => s.stage), not_available: report.stages.filter((s) => !s.ran).map((s) => s.stage), failed: report.stages.filter((s) => s.ok === false).map((s) => s.stage),
      claims: report.claims.map((c) => ({ id: c.id, label: c.label })), human_review: report.human_review.decision,
    },
    errors: result.errors.map((e) => e.code), uncertain, envelope: env, result, events: [...o.events], chain_head: o.events.at(-1)?.hash ?? null,
  };
  return { ...body, signature: null, receipt_hash: await hashBody(body) };
}

// Sign a built receipt with the issuer's key. Editing it afterwards breaks the signature.
export const signReceipt = async (r: Receipt, keys: CryptoKeyPair): Promise<Receipt> => ({ ...r, signature: await signHash(r.receipt_hash, keys) });

export type ReceiptCheck = { valid: boolean; problems: string[]; notes: string[]; signer: { key_id: string; trusted: boolean | null } | null };

// trustedKeys: the key ids whose issuer you know. Without them, a valid signature still names its key.
export async function verifyReceipt(data: unknown, o: { trustedKeys?: string[] } = {}): Promise<ReceiptCheck> {
  const r = data as Receipt;
  const problems: string[] = [];
  const notes = ["A valid receipt shows the record is consistent. It does not show that the result is true."];
  if (r?.schema !== "fabric.receipt/1" || !Array.isArray(r.events) || !r.result?.artifact || !Array.isArray(r.result.evidence) || !r.envelope || !r.executed || !r.outcome) return { valid: false, problems: ["not a fabric.receipt/1 document"], notes, signer: null };
  const { receipt_hash, signature, ...body } = r;
  const intact = (await hashBody(body)) === receipt_hash;
  if (!intact) problems.push("the receipt hash does not match its content");
  problems.push(...(await verifyChain(r.events, r.execution_id)));
  if (r.chain_head !== (r.events.at(-1)?.hash ?? null)) problems.push("events are missing after the recorded chain head");
  const env = r.events.find((e) => e.type === "envelope");
  if (r.executed.network_hash !== r.envelope.network_hash || r.result.artifact.hash !== r.envelope.network_hash || env?.data.network_hash !== r.envelope.network_hash) problems.push("artifact hashes do not match across the envelope, the log and the result");
  if (r.result.execution_id !== r.execution_id || r.envelope.execution_id !== r.execution_id) problems.push("parts of the receipt name another execution");
  const last = lastStatus(r.events);
  if (last !== r.outcome.status || r.result.status !== r.outcome.status) problems.push(`inconsistent status: log ${last}, result ${r.result.status}, receipt ${r.outcome.status}`);
  if ((r.result.payload ? await sha256(r.result.payload.text) : null) !== r.outcome.payload_hash || r.result.payload_hash !== r.outcome.payload_hash) problems.push("the result payload does not match its reference");
  const hashes = new Set(r.events.map((e) => e.hash));
  if (r.result.evidence.some((h) => !hashes.has(h))) problems.push("the result cites events that are not in the log");
  let signer: ReceiptCheck["signer"] = null;
  if (!signature) notes.push("Unsigned: integrity of the record can be checked, its author cannot.");
  else {
    const s = await checkSignature(receipt_hash, signature);
    if (!s.valid) problems.push(s.problem!);
    // The signature covers the recorded hash, so once the content differs from it nobody signed this content.
    else if (!intact) notes.push(`The signature by key ${signature.key_id.slice(0, 19)} is for the original content, not for this one.`);
    else {
      signer = { key_id: signature.key_id, trusted: o.trustedKeys ? o.trustedKeys.includes(signature.key_id) : null };
      notes.push(signer.trusted ? `Signed by a key you trust (${signature.key_id.slice(0, 19)}).` : `Signed by key ${signature.key_id.slice(0, 19)}${signer.trusted === false ? ", which is not one you trust" : ""}: the signature holds, but who owns the key is not known here.`);
    }
  }
  return { valid: problems.length === 0, problems, notes, signer };
}
