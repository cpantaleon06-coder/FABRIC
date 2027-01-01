// The runtime contract. Fabric's orchestration only talks to this interface, so a new runtime is
// a new adapter registered here, with no change to the orchestration code.
import type { Offer } from "./capabilities.ts";
import type { Envelope } from "./envelope.ts";
import type { Inspection } from "./inspect.ts";
import type { ExecutionStatus } from "./state.ts";
import type { EventLog } from "./evidence.ts";
import { fabricError, type FabricError } from "./errors.ts";
import { waitFor } from "./limits.ts";

export type RuntimeInfo = {
  id: string;
  version: string;
  formats: string[]; // network definition formats it executes
  protocols: string[];
  capabilities: Offer[];
  restrictions: { environment: string[]; resources: string[]; network: string[] };
  features: { validation: boolean; execution: boolean; cancellation: boolean; resume: boolean };
};

export type ValidationResult = { ok: boolean; errors: string[]; warnings: string[] };
export type Prepared = { envelope: Envelope; inspection: Inspection; network: string };
// Secrets and consent stay with the initiating environment: they are passed per call, never stored in the envelope.
export type ExecuteHooks = { handoffEvidence?: (trace: any[], remote: any, approvedText: string) => Record<string, unknown> | null; credentials?: { key: string; router?: string; model?: string }; consentMode?: "ask" | "once" | "deny"; onConsent?: (request: { origin: string; text: string; kind?: string }) => Promise<"allow" | "decline">; log: EventLog; register?: (engine: any) => void; signal?: AbortSignal }; // signal: the caller no longer wants the run
export type RawOutcome = { status: ExecutionStatus; output: string | null; errors: FabricError[]; operations: { id: string; kind: string; target: string; outcome: string }[]; model?: string };

export interface RuntimeAdapter {
  inspect(): RuntimeInfo;
  getCapabilities(): Offer[];
  validate(inspection: Inspection, network: string): ValidationResult;
  prepare(envelope: Envelope, inspection: Inspection): Promise<Prepared>;
  execute(prepared: Prepared, input: string, hooks: ExecuteHooks): Promise<RawOutcome>;
  cancel(executionId: string): { supported: boolean; error?: FabricError };
  getExecutionStatus(executionId: string): ExecutionStatus;
  health(): Promise<{ ok: boolean; detail: string }>;
}

export class RuntimeRegistry {
  private adapters = new Map<string, RuntimeAdapter>();
  register(adapter: RuntimeAdapter) {
    const id = adapter.inspect().id;
    if (this.adapters.has(id)) throw new Error(`runtime ${id} is already registered`);
    this.adapters.set(id, adapter);
  }
  get(id: string): RuntimeAdapter | undefined { return this.adapters.get(id); }
  list(): RuntimeInfo[] { return [...this.adapters.values()].map((a) => a.inspect()); }
}

type Operation = RawOutcome["operations"][number];

// Race a turn against a timeout. "timeout" means the turn did not answer in time, not that it stopped.
// A turn whose own answer can be the word "timeout" needs waitFor (limits.ts), which tells them apart.
export async function withTimeout<T>(turn: Promise<T>, ms: number): Promise<T | "timeout"> {
  const r = await waitFor(turn, ms);
  return "value" in r ? r.value : "timeout";
}

// The tokens a provider says a call used, or nothing when it does not say.
export const tokensOf = (usage: any): { prompt_tokens?: number; completion_tokens?: number } =>
  Number.isInteger(usage?.prompt_tokens) && Number.isInteger(usage?.completion_tokens) ? { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens } : {};

// How every adapter closes a turn: log its operations, errors and output, call it partial when an
// operation failed, and log the final state. Returns that state.
export async function closeTurn(o: { log: EventLog; source: string; id: string; operations: Operation[]; errors: FabricError[]; output: string | null; status: ExecutionStatus }): Promise<ExecutionStatus> {
  let status = o.status;
  if (status === "COMPLETED" && o.output != null && o.operations.some((x) => x.outcome === "failed")) {
    o.errors.push(fabricError("PARTIAL_RESULT", "some operations failed, so the answer may be partial", { origin: o.source, execution_id: o.id }));
    status = "PARTIALLY_COMPLETED";
  }
  for (const x of o.operations) await o.log.append("operation", o.source, x);
  for (const e of o.errors) await o.log.append("error", o.source, { code: e.code, description: e.description });
  if (o.output != null) await o.log.append("output", o.source, { length: o.output.length });
  await o.log.append("state", o.source, { status });
  return status;
}
