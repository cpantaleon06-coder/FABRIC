// Retries without repeating effects. Each operation has an idempotency key. A key that already
// completed returns its first result; a key whose outcome is unknown is never run again without
// reconciliation. Fabric does not claim exactly-once: the semantics below say what holds.
import { fabricError, type ErrorCode, type FabricError } from "./errors.ts";

export type Semantics = "at-least-once (read)" | "idempotent effect" | "at-most-once";
export type OpRecord = { key: string; status: "started" | "confirmed" | "failed" | "unknown"; result?: unknown; error?: FabricError; attempts: number };
export interface IdempotencyStore { get(key: string): OpRecord | undefined; set(rec: OpRecord): void }
export class MemoryStore implements IdempotencyStore {
  private m = new Map<string, OpRecord>();
  get(k: string) { return this.m.get(k); }
  set(r: OpRecord) { this.m.set(r.key, { ...r }); }
}

// An operation reports a lost confirmation by throwing an error with code UNKNOWN_OUTCOME.
export class OperationError extends Error { code: ErrorCode; constructor(code: ErrorCode, message: string) { super(message); this.code = code; } }

export type RunResult<T> = { status: "confirmed" | "failed" | "unknown" | "duplicate"; result?: T; error?: FabricError; attempts: number; semantics: Semantics };

export async function runOperation<T>(o: {
  key: string; effect: "read" | "write"; idempotent?: boolean; store: IdempotencyStore; fn: (attempt: number) => Promise<T>;
  retry?: { max: number; baseMs: number }; sleep?: (ms: number) => Promise<void>; reconcile?: () => Promise<{ happened: boolean; result?: T }>; execution_id?: string; origin?: string;
}): Promise<RunResult<T>> {
  const semantics: Semantics = o.effect === "read" ? "at-least-once (read)" : o.idempotent ? "idempotent effect" : "at-most-once";
  const ctx = { origin: o.origin ?? "reliability", execution_id: o.execution_id };
  const sleep = o.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms)));
  const prev = o.store.get(o.key);
  if (prev?.status === "confirmed") return { status: "duplicate", result: prev.result as T, error: fabricError("DUPLICATE_OPERATION", `operation ${o.key} already completed`, ctx), attempts: 0, semantics };
  if (prev && (prev.status === "unknown" || prev.status === "started")) {
    if (!o.reconcile) return { status: "unknown", error: fabricError("UNKNOWN_OUTCOME", `operation ${o.key} may have happened; reconcile before running it again`, ctx), attempts: prev.attempts, semantics };
    const r = await o.reconcile();
    if (r.happened) { o.store.set({ key: o.key, status: "confirmed", result: r.result, attempts: prev.attempts }); return { status: "confirmed", result: r.result, attempts: prev.attempts, semantics }; }
  }
  const safeToRetry = o.effect === "read" || !!o.idempotent;
  const max = safeToRetry ? (o.retry?.max ?? 3) : 1;
  let attempts = prev?.attempts ?? 0;
  for (let i = 0; i < max; i++) {
    attempts++;
    o.store.set({ key: o.key, status: "started", attempts });
    try {
      const result = await o.fn(attempts);
      o.store.set({ key: o.key, status: "confirmed", result, attempts });
      return { status: "confirmed", result, attempts, semantics };
    } catch (err: any) {
      // An unclassified failure of a write that is not idempotent may come after its effect: running it again could repeat it.
      const unknown = (err instanceof OperationError && err.code === "UNKNOWN_OUTCOME") || (!safeToRetry && !(err instanceof OperationError));
      const code: ErrorCode = unknown ? "UNKNOWN_OUTCOME" : err instanceof OperationError ? err.code : "EXECUTION_ERROR";
      const error = fabricError(code, String(err?.message ?? err), ctx);
      if (unknown) { o.store.set({ key: o.key, status: "unknown", error, attempts }); return { status: "unknown", error, attempts, semantics }; }
      if (!error.retryable || i === max - 1) { o.store.set({ key: o.key, status: "failed", error, attempts }); return { status: "failed", error, attempts, semantics }; }
      await sleep((o.retry?.baseMs ?? 500) * 2 ** i);
    }
  }
  throw new Error("unreachable");
}
