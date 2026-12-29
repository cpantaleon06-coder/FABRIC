// The whole lifecycle, under one execution id (discovery.ts finds the manifest): inspect, pin, check compatibility, build
// the envelope, run, verify, and write the receipt. A failure at any step still yields a result
// and a receipt, so the evidence of what happened is never lost.
import { sha256 } from "@fabric/core";
import { compatibilityReport, evaluateCompatibility, type CompatibilityResult, type Requirement } from "./capabilities.ts";
import { createEnvelope, validateEnvelope, type Envelope } from "./envelope.ts";
import { fabricError, type ErrorCode, type FabricError } from "./errors.ts";
import { EventLog, lastStatus } from "./evidence.ts";
import { inspectArtifact, peersOf, requirementsOf, type Inspection } from "./inspect.ts";
import { urlsIn } from "./provenance.ts";
import { buildReceipt, type Receipt } from "./receipt.ts";
import type { Claim, CompletionStatus, ResultContract } from "./result.ts";
import type { ExecuteHooks, RawOutcome, RuntimeRegistry } from "./runtime.ts";
import type { Oracle, Validator, VerifierLimits } from "./validators.ts";
import { verifyResult, type HumanReview, type VerificationReport } from "./verify.ts";

// Milliseconds per stage of this run, for profiling. Not evidence: it is in no result or receipt.
export type Stage = "inspection" | "compatibility" | "envelope" | "preparation" | "execution" | "verification" | "receipt";
export type LifecycleRun = { execution_id: string; inspection: Inspection | null; compatibility: CompatibilityResult | null; report_text: string; envelope: Envelope | null; log: EventLog; result: ResultContract | null; verification: VerificationReport | null; receipt: Receipt | null; errors: FabricError[]; timings?: Partial<Record<Stage, number>> };

// A source the runtime or the answer names may not parse as a URL; that must not lose the run.
const originOf = (u: string) => { try { return new URL(u).origin; } catch { return null; } };
const done = new Set<CompletionStatus>(["COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "OUTCOME_UNKNOWN"]);

export async function runLifecycle(o: {
  manifestUrl: string; network?: string; input: string; registry: RuntimeRegistry; runtimeId: string; initiatingOrigin: string;
  hooks: Omit<ExecuteHooks, "log">; validators?: Validator[]; oracles?: Oracle[]; review?: HumanReview; claims?: (text: string) => Claim[];
  outputSchema?: string; extraRequirements?: Requirement[]; timeoutMs?: number; maxModelCalls?: number; verifierLimits?: Omit<VerifierLimits, "signal">; signal?: AbortSignal; fetch?: typeof fetch; onEvent?: (run: LifecycleRun) => void;
}): Promise<LifecycleRun> {
  const base = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  // signal: the caller cancels the run. It reaches every read, the runtime and the verifiers.
  const f: typeof fetch = o.signal ? (input, init) => base(input, { ...init, signal: init?.signal ? AbortSignal.any([o.signal!, init.signal]) : o.signal }) : base;
  const execution_id = crypto.randomUUID();
  const log = new EventLog(execution_id);
  const run: LifecycleRun = { execution_id, inspection: null, compatibility: null, report_text: "", envelope: null, log, result: null, verification: null, receipt: null, errors: [], timings: {} };
  let mark = performance.now();
  const lap = (stage: Stage) => { const now = performance.now(); run.timings![stage] = now - mark; mark = now; };
  const secrets = o.hooks.credentials?.key ? [o.hooks.credentials.key] : [];
  const tick = () => o.onEvent?.(run);
  const error = async (code: ErrorCode, msg: string) => { const e = fabricError(code, msg, { origin: "fabric.lifecycle", execution_id, secrets }); run.errors.push(e); await log.append("error", "fabric", { code, description: e.description }); };
  const adapter = o.registry.get(o.runtimeId);
  let raw: RawOutcome = { status: "FAILED", output: null, errors: [], operations: [] };

  try {
    if (!adapter) throw Object.assign(new Error(`no runtime ${o.runtimeId}`), { code: "RUNTIME_INCOMPATIBLE" });
    const rt = adapter.inspect();
    // 2-4: retrieve, inspect, pin.
    run.inspection = await inspectArtifact(o.manifestUrl, f);
    o.signal?.throwIfAborted();
    const network = o.network ?? run.inspection.networks[0]?.name;
    await log.append("inspected", "fabric", { manifest_url: o.manifestUrl, artifact_hash: run.inspection.artifact_hash, networks: run.inspection.networks.map((n) => ({ name: n.name, hash: n.hash, ok: n.validation.ok })) });
    lap("inspection");
    tick();
    // 5: compatibility.
    const reqs = requirementsOf(run.inspection, network);
    const all = reqs ? [...reqs, ...(o.extraRequirements ?? [])] : null;
    run.compatibility = evaluateCompatibility(all, rt, run.inspection.artifact_hash, peersOf(run.inspection));
    const n = run.inspection.networks.find((x) => x.name === network);
    run.report_text = compatibilityReport(run.compatibility, n && { name: n.name, version: n.version, hash: n.hash });
    await log.append("compatibility", "fabric", { outcome: run.compatibility.outcome, missing: run.compatibility.missing, restricted: run.compatibility.restricted });
    lap("compatibility");
    // 6: envelope.
    run.envelope = createEnvelope({ inspection: run.inspection, network, runtime: { id: rt.id, version: rt.version }, capabilities: all ?? [], initiating_origin: o.initiatingOrigin, output_schema: o.outputSchema, timeout_ms: o.timeoutMs, max_model_calls: o.maxModelCalls, id: execution_id });
    const ev = validateEnvelope(run.envelope, { secrets });
    if (!ev.ok) throw Object.assign(new Error(ev.errors.join("; ")), { code: "POLICY_DENIED" });
    await log.append("envelope", "fabric", run.envelope as any);
    lap("envelope");
    tick();
    // 7: capabilities.
    if (!run.compatibility.feasible) {
      // Another origin's network is a policy refusal, whichever runtime was picked.
      const foreign = run.compatibility.missing.some((m) => m.capability === "network.execute") && rt.capabilities.some((c) => c.capability === "network.execute");
      await error(run.compatibility.outcome === "UNKNOWN" ? "VERIFICATION_UNAVAILABLE" : foreign ? "ORIGIN_BLOCKED" : "RUNTIME_INCOMPATIBLE", run.report_text);
      await log.append("state", "fabric", { status: "FAILED" });
    } else {
      // 8-9: execute and capture events.
      const prepared = await adapter.prepare(run.envelope, run.inspection);
      lap("preparation");
      raw = await adapter.execute(prepared, o.input, { signal: o.signal, ...o.hooks, log });
      run.errors.push(...raw.errors);
      // The log decides, not the runtime's word. A turn the log never closes has an unknown outcome.
      const logged = lastStatus(log.events);
      if (logged !== raw.status) {
        await error("INTEGRITY_MISMATCH", `the runtime reported ${raw.status} but its log ends in ${logged ?? "no state"}`);
        if (!done.has(logged as CompletionStatus)) await log.append("state", "fabric", { status: "OUTCOME_UNKNOWN" });
      }
    }
  } catch (err: any) {
    const last = lastStatus(log.events);
    const cancelled = !last && o.signal?.aborted; // before anything ran, so nothing can still be running
    await error(cancelled ? "CANCELLED" : (err?.code as ErrorCode) ?? "EXECUTION_ERROR", cancelled ? "cancelled before the run started" : String(err?.message ?? err));
    if (!last || !done.has(last as CompletionStatus)) await log.append("state", "fabric", { status: cancelled ? "CANCELLED" : "FAILED" });
  }
  if (run.timings!.preparation != null) lap("execution");
  tick();

  // The result, also for a failure. Without an envelope there is nothing to bind it to.
  const lastState = (lastStatus(log.events) as CompletionStatus) ?? "FAILED";
  if (run.envelope && run.inspection) {
    const env = run.envelope;
    const net = run.inspection.networks.find((x) => x.name === env.network.name)!;
    const text = raw.output;
    run.result = {
      schema: "fabric.result/1", execution_id, result_id: crypto.randomUUID(),
      agent: { network: net.name, front_man: net.front_man, origin: run.inspection.origin },
      artifact: { manifest_url: run.inspection.manifest_url, version: net.version, hash: net.hash }, runtime: env.runtime, executed_at: new Date().toISOString(),
      status: lastState, output_schema: env.output_schema, payload: text == null ? null : { text }, payload_hash: text == null ? null : await sha256(text),
      claims: text == null ? [] : o.claims ? o.claims(text) : [{ id: "answer", text }],
      sources: [
        ...(text ? urlsIn(text).filter((u) => originOf(u)).map((u) => ({ uri: u, origin: originOf(u)!, declared_by: "agent" as const })) : []),
        ...raw.operations.filter((x) => x.kind === "remote_agent").map((x) => ({ uri: x.target, origin: originOf(x.target) ?? "unknown", declared_by: "runtime" as const })),
      ],
      evidence: log.events.filter((e) => ["operation", "output", "state", "error"].includes(e.type)).map((e) => e.hash),
      errors: run.errors, provenance: { model: raw.model ?? o.hooks.credentials?.model ?? null, operations: [...raw.operations] },
    };
    // 10-15: verification. 16: receipt.
    run.verification = await verifyResult({ result: run.result, envelope: env, events: log.events, validators: o.validators, oracles: o.oracles, review: o.review, fetch: f, limits: { ...o.verifierLimits, signal: o.signal } });
    for (const s of run.verification.stages) await log.append(s.stage === "independent" ? "oracle" : s.stage === "human" ? "review" : "validation", "fabric", { stage: s.stage, ran: s.ran, ok: s.ok });
    lap("verification");
    run.receipt = await buildReceipt({ envelope: env, input: o.input, result: run.result, events: log.events, report: run.verification });
    lap("receipt");
  }
  tick();
  return run;
}
