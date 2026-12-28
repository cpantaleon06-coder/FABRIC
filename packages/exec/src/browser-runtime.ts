// The browser runtime adapter: Fabric's contract on top of the official Open Agentic Web runtime,
// unmodified. The adapter pins what it inspected (the network document is served to the runtime
// as inspected, and the actions module hash is checked again just before the run), records the
// runtime's own trace as operations, and keeps keys and consent with the page that started it.
import { withNetwork } from "@fabric/core";
import { classifyRuntimeError, fabricError, type FabricError } from "./errors.ts";
import { recheckArtifact, type Inspection } from "./inspect.ts";
import type { ExecuteHooks, Prepared, RawOutcome, RuntimeAdapter, RuntimeInfo, ValidationResult } from "./runtime.ts";
import type { Envelope } from "./envelope.ts";
import type { ExecutionStatus } from "./state.ts";

export type EngineFactory = (o: { originUrl: string; key: string; router?: string; model?: string }) => Promise<any>;

export function browserRuntime(o: { version: string; origin: string; createEngine: EngineFactory; fetch?: typeof fetch }): RuntimeAdapter {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const status = new Map<string, ExecutionStatus>();
  const info: RuntimeInfo = {
    id: "oaw-browser",
    version: o.version,
    formats: ["open-agentic-web/network+json"],
    protocols: ["open-agentic-web/agent-manifest", "open-agentic-web/remote-agent"],
    capabilities: [
      { capability: "network.execute" },
      { capability: "browser.execute" },
      { capability: "site.actions", restriction: "loaded by the official runtime from the site; Fabric checks the module hash before and after the run, so a change and change back in between cannot be seen" },
      { capability: "http.origin", origins: "allowed_peers", restriction: "only origins in this site's allowed_peers, and only after the visitor allows each call on a consent card" },
    ],
    restrictions: {
      environment: ["runs in the page of the site that publishes the network", "site actions load only from that site's manifest module; Fabric never imports another origin's code"],
      resources: ["steps per agent: the network's max_steps (12 by default)", "composition depth: 5", "no cancellation: a started turn runs to its end"],
      network: ["model calls go only to the provider the visitor configured", "credentials are never forwarded to partners", "partners receive only the request text, not the chat or other context"],
    },
    features: { validation: true, execution: true, cancellation: false, resume: false },
  };
  const page = new URL(o.origin).origin;

  return {
    inspect: () => info,
    getCapabilities: () => info.capabilities,
    validate(inspection: Inspection, network: string): ValidationResult {
      const errors: string[] = [];
      const warnings: string[] = [];
      const n = inspection.networks.find((x) => x.name === network);
      if (!n) errors.push(`no network ${network} in the artifact`);
      else errors.push(...n.validation.errors), warnings.push(...n.validation.warnings);
      if (!inspection.manifest_validation.ok) errors.push(...inspection.manifest_validation.errors);
      if (inspection.actions.module_error) errors.push(`the actions module could not be read (${inspection.actions.module_error}), so a change before the run could not be detected`);
      if (inspection.origin !== page && !inspection.allowed_peers.length) {
        // shortcut: only this site's own networks are run here; another origin's network is reached as a partner from a network that lists it.
        errors.push(`${inspection.origin} is another origin: its network runs on its own site, reached as a partner after consent`);
      }
      return { ok: errors.length === 0, errors, warnings };
    },
    async prepare(envelope: Envelope, inspection: Inspection): Promise<Prepared> {
      const v = this.validate(inspection, envelope.network.name);
      if (!v.ok) throw Object.assign(new Error(v.errors.join("; ")), { code: inspection.origin !== page ? "ORIGIN_BLOCKED" : "SCHEMA_VIOLATION" });
      if (envelope.artifact_hash !== inspection.artifact_hash) throw Object.assign(new Error("the envelope was made for another inspection"), { code: "INTEGRITY_MISMATCH" });
      status.set(envelope.execution_id, "NOT_STARTED");
      return { envelope, inspection, network: envelope.network.name };
    },
    async execute(p: Prepared, input: string, hooks: ExecuteHooks): Promise<RawOutcome> {
      const { envelope: env, inspection } = p;
      const id = env.execution_id;
      const log = hooks.log;
      const errors: FabricError[] = [];
      const secrets = hooks.credentials?.key ? [hooks.credentials.key] : [];
      const fail = async (code: FabricError["code"], msg: string, to: ExecutionStatus): Promise<RawOutcome> => {
        const e = fabricError(code, msg, { origin: info.id, execution_id: id, secrets });
        errors.push(e);
        await log.append("error", info.id, { code: e.code, description: e.description });
        status.set(id, to);
        await log.append("state", info.id, { status: to });
        return { status: to, output: null, errors, operations: [] };
      };
      if (!hooks.credentials?.key) return fail("POLICY_DENIED", "no model key: the visitor must add their own key", "FAILED");
      // Detect a change between inspection and execution.
      const re = await recheckArtifact(inspection, f).catch((err) => ({ changed: true, changes: [`cannot fetch it again: ${err.message}`] }));
      if (re.changed) return fail("ARTIFACT_CHANGED", `changed since inspection: ${re.changes.join(", ")}`, "FAILED");
      status.set(id, "RUNNING");
      await log.append("state", info.id, { status: "RUNNING" });
      const engine = await o.createEngine({ originUrl: new URL("./", inspection.manifest_url).href, key: hooks.credentials.key, router: hooks.credentials.router, model: hooks.credentials.model });
      engine.onConsent = async (req: any) => {
        const origin = String(req?.peerOrigin ?? req?.origin ?? "unknown");
        const decision = hooks.onConsent ? await hooks.onConsent({ origin, text: String(req?.requestText ?? req?.text ?? "") }) : "decline";
        await log.append("consent", "visitor", { origin, decision });
        return decision;
      };
      const pinned = inspection.documents[env.network.url];
      let output: string | null = null;
      let to: ExecutionStatus = "COMPLETED";
      const run = withNetwork(env.network.url, pinned, async () => {
        await engine.loadTop();
        hooks.register?.(engine);
        return engine.runTurn(input);
      });
      let timer: any;
      const timeout = new Promise<"timeout">((ok) => (timer = setTimeout(() => ok("timeout"), env.timeout_ms)));
      try {
        const r = await Promise.race([run, timeout]);
        if (r === "timeout") {
          to = "OUTCOME_UNKNOWN";
          errors.push(fabricError("TIMEOUT", `no answer within ${env.timeout_ms} ms; the runtime cannot cancel, so the turn may still be running`, { origin: info.id, execution_id: id }));
        } else output = String((r as any)?.text ?? "");
      } catch (err: any) {
        to = "FAILED";
        const msg = String(err?.message ?? err);
        errors.push(fabricError(classifyRuntimeError(msg), msg, { origin: info.id, execution_id: id, secrets }));
      } finally {
        clearTimeout(timer);
      }
      // The official runtime imports the actions module itself, so Fabric cannot pin its bytes.
      // A second check after the run narrows the window: a change that is undone before it stays unseen.
      const after = await recheckArtifact(inspection, f).catch((err) => ({ changed: true, changes: [`cannot fetch it again: ${err.message}`] }));
      if (after.changed) {
        to = "FAILED";
        errors.push(fabricError("ARTIFACT_CHANGED", `changed during the run: ${after.changes.join(", ")}, so the answer may come from other code than was inspected`, { origin: info.id, execution_id: id }));
      }
      const operations = operationsFrom(engine.trace?.events ?? [], inspection.provider_origin);
      for (const op of operations) await log.append("operation", info.id, op);
      for (const e of errors) await log.append("error", info.id, { code: e.code, description: e.description });
      if (output != null) await log.append("output", info.id, { length: output.length });
      if (to === "COMPLETED" && operations.some((x) => x.outcome === "failed") && output != null) {
        errors.push(fabricError("PARTIAL_RESULT", "some operations failed, so the answer may be partial", { origin: info.id, execution_id: id }));
        to = "PARTIALLY_COMPLETED";
      }
      status.set(id, to);
      await log.append("state", info.id, { status: to });
      return { status: to, output, errors, operations, model: engine.modelOverride || null };
    },
    cancel: (executionId: string) => ({ supported: false, error: fabricError("CAPABILITY_MISSING", "the official runtime cannot cancel a running turn", { origin: info.id, execution_id: executionId }) }),
    getExecutionStatus: (executionId: string) => status.get(executionId) ?? "NOT_STARTED",
    async health() {
      try { const r = await f(new URL("runtime/engine.js", o.origin).href, { method: "HEAD" }); return { ok: r.ok, detail: r.ok ? "runtime files reachable" : `runtime files: HTTP ${r.status}` }; }
      catch (err: any) { return { ok: false, detail: String(err?.message ?? err) }; }
    },
  };
}

// The runtime's own trace, as Fabric operations.
export function operationsFrom(events: any[], provider: string | null) {
  const ends = events.filter((e) => e.phase === "end");
  return ends.flatMap((e, i) => {
    const outcome = e.status === "error" ? "failed" : "confirmed";
    if (e.kind === "model_call") return [{ id: `op-${i}`, kind: "model_call", target: provider ?? "model provider", effect: "read", outcome }];
    if (e.kind === "tool" && e.toolKind === "website") return [{ id: `op-${i}`, kind: "site_action", target: `site-action:${String(e.tool).replace(/^website_/, "")}`, effect: "read", outcome }];
    if (e.kind === "remote_call") return [{ id: `op-${i}`, kind: "remote_agent", target: `${e.peerOrigin}/${e.network}`, effect: "write", outcome }];
    return [];
  });
}
