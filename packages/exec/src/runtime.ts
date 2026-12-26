// The runtime contract. Fabric's orchestration only talks to this interface, so a new runtime is
// a new adapter registered here, with no change to the orchestration code.
import type { Offer } from "./capabilities.ts";
import type { Envelope } from "./envelope.ts";
import type { Inspection } from "./inspect.ts";
import type { ExecutionStatus } from "./state.ts";
import type { EventLog } from "./evidence.ts";
import type { FabricError } from "./errors.ts";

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
export type ExecuteHooks = { credentials?: { key: string; router?: string; model?: string }; onConsent?: (request: { origin: string; text: string }) => Promise<"allow" | "decline">; log: EventLog; register?: (engine: any) => void };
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
