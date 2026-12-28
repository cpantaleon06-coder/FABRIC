// Execution states, their legal transitions, and checkpoints. A checkpoint records operations
// and references, never model conversation or reasoning, so it can be checked and moved safely.
import type { RuntimeInfo } from "./runtime.ts";

export const STATUSES = ["NOT_STARTED", "RUNNING", "PAUSED", "INTERRUPTED", "RECOVERABLE", "PARTIALLY_COMPLETED", "COMPLETED", "FAILED", "CANCELLED", "OUTCOME_UNKNOWN"] as const;
export type ExecutionStatus = (typeof STATUSES)[number];

export const TRANSITIONS: Record<ExecutionStatus, ExecutionStatus[]> = {
  NOT_STARTED: ["RUNNING", "CANCELLED", "FAILED"],
  RUNNING: ["PAUSED", "INTERRUPTED", "PARTIALLY_COMPLETED", "COMPLETED", "FAILED", "CANCELLED", "OUTCOME_UNKNOWN"],
  PAUSED: ["RUNNING", "CANCELLED"],
  INTERRUPTED: ["RECOVERABLE", "FAILED", "OUTCOME_UNKNOWN"],
  RECOVERABLE: ["RUNNING", "CANCELLED"],
  OUTCOME_UNKNOWN: ["RECOVERABLE", "COMPLETED", "FAILED"], // only after reconciliation
  PARTIALLY_COMPLETED: [],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
};
export const isTerminal = (s: ExecutionStatus) => TRANSITIONS[s].length === 0;
export const canTransition = (from: ExecutionStatus, to: ExecutionStatus) => TRANSITIONS[from].includes(to);

export type Operation = { id: string; idempotency_key: string; kind: "model_call" | "site_action" | "remote_agent" | "mcp_call"; effect: "read" | "write"; outcome: "pending" | "confirmed" | "failed" | "unknown" };

export type Checkpoint = {
  schema_version: 1;
  execution_id: string;
  stage: string;
  status: ExecutionStatus;
  completed: Operation[];
  pending: Operation[];
  artifact_refs: string[]; // hashes
  result_refs: string[];
  runtime: { id: string; version: string };
  created_at: string;
};

export function validateCheckpoint(c: any): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (c?.schema_version !== 1) errors.push(`unsupported checkpoint schema version ${c?.schema_version}`);
  for (const k of ["execution_id", "stage", "status", "runtime", "created_at"]) if (c?.[k] == null) errors.push(`missing ${k}`);
  if (c?.status && !STATUSES.includes(c.status)) errors.push(`unknown status ${c.status}`);
  if (!Array.isArray(c?.completed) || !Array.isArray(c?.pending)) errors.push("completed and pending must be lists");
  const ops: unknown[] = [...(Array.isArray(c?.completed) ? c.completed : []), ...(Array.isArray(c?.pending) ? c.pending : [])];
  if (ops.some((o) => !o || typeof o !== "object")) errors.push("every operation must be an object");
  const keys = ops.filter((o): o is Operation => !!o && typeof o === "object").map((o) => o.idempotency_key);
  if (new Set(keys).size !== keys.length) errors.push("an idempotency key appears twice");
  if (JSON.stringify(c ?? {}).match(/"(messages|history|reasoning)"/)) errors.push("a checkpoint must not hold conversation or reasoning");
  return { ok: errors.length === 0, errors };
}

// Whether this checkpoint can resume on this runtime. Unsupported cases say why; nothing is faked.
export function canResume(c: Checkpoint, runtime: RuntimeInfo): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const v = validateCheckpoint(c);
  if (!v.ok) return { ok: false, reasons: v.errors }; // the checks below read its fields
  if (!runtime.features.resume) reasons.push(`runtime ${runtime.id} cannot resume an execution`);
  if (c.runtime.id !== runtime.id) reasons.push(`migration from ${c.runtime.id} to ${runtime.id} is not supported`);
  if (!["PAUSED", "RECOVERABLE"].includes(c.status)) reasons.push(`a ${c.status} execution cannot resume`);
  const unknown = c.pending.filter((o) => o.effect === "write" && o.outcome === "unknown");
  if (unknown.length) reasons.push(`reconcile first: ${unknown.map((o) => o.id).join(", ")} may already have happened`);
  return { ok: reasons.length === 0, reasons };
}
