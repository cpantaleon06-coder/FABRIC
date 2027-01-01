// The browser runtime adapter: Fabric's contract on top of the official Open Agentic Web runtime,
// unmodified. The adapter pins what it inspected (the network document is served to the runtime
// as inspected, and the actions module hash is checked again just before the run), records the
// runtime's own trace as operations, and keeps keys and consent with the page that started it.
import { loadPinnedTop } from "@fabric/core";
import { classifyRuntimeError, fabricError, type FabricError } from "./errors.ts";
import { recheckArtifact, sitePaidRouter, type Inspection } from "./inspect.ts";
import { LIMITS, waitFor, withDeadline } from "./limits.ts";
import { closeTurn, tokensOf, type ExecuteHooks, type Prepared, type RawOutcome, type RuntimeAdapter, type RuntimeInfo, type ValidationResult } from "./runtime.ts";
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
      { capability: "network.execute", origins: [new URL(o.origin).origin] },
      { capability: "browser.execute" },
      { capability: "site.actions", restriction: "loaded by the official runtime from the site; Fabric checks the module hash before and after the run, so a change and change back in between cannot be seen" },
      { capability: "http.origin", origins: "allowed_peers", restriction: "only origins in this site's allowed_peers, and only after the visitor allows each call on a consent card" },
    ],
    restrictions: {
      environment: ["runs in the page of the site that publishes the network", "site actions load only from that site's manifest module; Fabric never imports another origin's code"],
      resources: ["steps per agent: the network's max_steps (12 by default)", "composition depth: 5", "no cancellation: a started turn runs to its end"],
      network: ["model calls go only to the provider the visitor configured, or without a key to a router the site pays for", "credentials are never forwarded to partners", "partners receive only the request text, not the chat or other context"],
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
      // Running another origin's network here would load its actions module into this page, next to the visitor's key.
      if (inspection.origin !== page) errors.push(`${inspection.origin} is another origin: its network runs on its own site, reached as a partner after consent`);
      return { ok: errors.length === 0, errors, warnings };
    },
    async prepare(envelope: Envelope, inspection: Inspection): Promise<Prepared> {
      const v = this.validate(inspection, envelope.network.name);
      if (!v.ok) throw Object.assign(new Error(v.errors.join("; ")), { code: inspection.origin !== page ? "ORIGIN_BLOCKED" : "SCHEMA_VIOLATION" });
      if (envelope.artifact_hash !== inspection.artifact_hash) throw Object.assign(new Error("the envelope was made for another inspection"), { code: "INTEGRITY_MISMATCH" });
      if (envelope.limits?.max_model_calls != null) throw Object.assign(new Error("the official runtime cannot limit the number of model calls"), { code: "CAPABILITY_MISSING" });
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
      if (!hooks.credentials?.key && !sitePaidRouter(inspection)) return fail("POLICY_DENIED", "no model key: the visitor must add their own key", "FAILED");
      const recheck = () => recheckArtifact(inspection, f).catch((err) => ({ changed: true, changes: [`cannot fetch it again: ${err.message}`] }));
      // Detect a change between inspection and execution.
      const re = await recheck();
      if (re.changed) return fail("ARTIFACT_CHANGED", `changed since inspection: ${re.changes.join(", ")}`, "FAILED");
      if (hooks.signal?.aborted) return fail("CANCELLED", "cancelled before the run started", "CANCELLED");
      status.set(id, "RUNNING");
      await log.append("state", info.id, { status: "RUNNING" });
      let engine: any;
      let open = true; // false once Fabric stops waiting: a turn left running gets no more consent, and writes nothing in a closed log
      const grants: { origin: string; text: string; id: string; offset: number }[] = [];
      const consent = async (req: any) => {
        if (!open) return "decline";
        const origin = String(req?.peerOrigin ?? req?.origin ?? "unknown");
        const decision = hooks.onConsent ? await hooks.onConsent({ origin, kind: req?.kind, text: String(req?.requestText ?? req?.text ?? "") }) : "decline";
        if (!open) return "decline"; // answered after the end: the record can no longer show it, so nothing is sent
        const grant = hooks.handoffEvidence && req.kind === "network" && decision === "allow"
          ? { origin, text: String(req.requestText), id: crypto.randomUUID(), offset: engine.trace.events.length } : null;
        if (grant) grants.push(grant);
        await log.append("consent", "visitor", { origin, decision, ...(hooks.consentMode && {mode: hooks.consentMode}), ...(grant && {grant_id: grant.id}) });
        return decision;
      };
      const pinned = inspection.documents[env.network.url];
      let output: string | null = null;
      let to: ExecutionStatus = "COMPLETED";
      const run = async () => {
        engine = await o.createEngine({ originUrl: new URL("./", inspection.manifest_url).href, key: hooks.credentials?.key ?? "", router: hooks.credentials?.router, model: hooks.credentials?.model });
        engine.onConsent = consent;
        const wanted = () => { if (!open) throw new Error("Fabric stopped waiting before the turn began"); };
        wanted();
        await loadPinnedTop(engine, { ...env.network, document: pinned, manifest: inspection.documents[inspection.manifest_url] });
        wanted();
        hooks.register?.(engine);
        return engine.runTurn(input);
      };
      try {
        const r = await waitFor(run(), env.timeout_ms, hooks.signal);
        if ("value" in r) output = String((r.value as any)?.text ?? "");
        else {
          to = "OUTCOME_UNKNOWN";
          errors.push(r.stopped === "timeout"
            ? fabricError("TIMEOUT", `no answer within ${env.timeout_ms} ms; the runtime cannot cancel, so the turn may still be running`, { origin: info.id, execution_id: id })
            : fabricError("CANCELLED", "Fabric stopped waiting; the runtime cannot cancel, so the turn may still be running", { origin: info.id, execution_id: id }));
        }
      } catch (err: any) {
        to = "FAILED";
        const msg = String(err?.message ?? err);
        errors.push(fabricError(classifyRuntimeError(msg), msg, { origin: info.id, execution_id: id, secrets }));
      } finally { open = false; }
      const trace: any[] = [...(engine?.trace?.events ?? [])];
      if (to === "OUTCOME_UNKNOWN") {
        // A call that began and did not end may still take effect: recorded as unknown, not left out.
        const ended = new Set(trace.filter((e) => e.phase === "end").map((e) => e.id));
        trace.push(...trace.filter((e) => e.phase === "start" && !ended.has(e.id)).map((e) => ({ ...e, phase: "end", status: "unknown" })));
      }
      // The official runtime imports the actions module itself, so Fabric cannot pin its bytes.
      // A second check after the run narrows the window: a change that is undone before it stays unseen.
      const after = await recheck();
      if (after.changed) {
        to = "FAILED";
        errors.push(fabricError("ARTIFACT_CHANGED", `changed during the run: ${after.changes.join(", ")}, so the answer may come from other code than was inspected`, { origin: info.id, execution_id: id }));
      }
      const remotes = inspection.networks.find((n) => n.name === env.network.name)?.dependencies.remote ?? [];
      const used = engine?.top?.llm?.baseUrl; // the router this run really called, which can differ from the manifest's
      const operations = operationsFrom(trace, URL.canParse(used) ? new URL(used).origin : inspection.provider_origin, remotes);
      // A single-use grant. Ambiguous concurrent requests receive no attribution.
      if (hooks.handoffEvidence && grants.length === 1) {
        const grant = grants[0];
        const starts = trace.slice(grant.offset).filter(e => e.kind === "remote_call" && e.phase === "start");
        const ends = trace.filter(e => e.phase === "end");
        const idx = ends.findIndex(e => e.kind === "remote_call" && e.id === starts[0]?.id);
        const op = operations.find(x => x.id === `op-${idx}`);
        if (starts.length === 1 && op && ends[idx]?.status === "ok" && starts[0].peerOrigin === grant.origin &&
            starts[0].requestPayload?.user_message?.text === grant.text) {
          const evidence = hooks.handoffEvidence(trace, ends[idx], grant.text);
          if (evidence) Object.assign(op, { grant_id: grant.id, evidence });
        }
      }
      to = await closeTurn({ log, source: info.id, id, operations, errors, output, status: to });
      status.set(id, to);
      return { status: to, output, errors, operations, model: engine?.modelOverride || inspection.networks.find((n) => n.name === env.network.name)?.model || null };
    },
    cancel: (executionId: string) => ({ supported: false, error: fabricError("CAPABILITY_MISSING", "the official runtime cannot cancel a running turn", { origin: info.id, execution_id: executionId }) }),
    getExecutionStatus: (executionId: string) => status.get(executionId) ?? "NOT_STARTED",
    async health() {
      try { const r = await withDeadline((signal) => f(new URL("runtime/engine.js", o.origin).href, { method: "HEAD", signal }), LIMITS.wait_ms); return { ok: r.ok, detail: r.ok ? "runtime files reachable" : `runtime files: HTTP ${r.status}` }; }
      catch (err: any) { return { ok: false, detail: String(err?.message ?? err) }; }
    },
  };
}

// The runtime's own trace, as Fabric operations. remotes: the partner URLs the inspected network
// names; the trace gives a partner only as a host with no scheme, so its URL is taken from there.
export function operationsFrom(events: any[], provider: string | null, remotes: string[] = []) {
  const parsed = remotes.flatMap((r) => { try { return [new URL(r)]; } catch { return []; } });
  const partner = (host: string, network: string) =>
    (parsed.find((u) => u.host === host && u.pathname.replace(/^\//, "") === network) ?? parsed.find((u) => u.host === host))?.href ?? `${host}/${network}`;
  const ends = events.filter((e) => e.phase === "end");
  return ends.flatMap((e, i) => {
    const outcome = e.status === "error" ? "failed" : e.status === "unknown" ? "unknown" : "confirmed";
    if (e.kind === "model_call") return [{ id: `op-${i}`, kind: "model_call", target: provider ?? "model provider", effect: "read", outcome, ...tokensOf(e.usage) }];
    if (e.kind === "tool" && e.toolKind === "website") return [{ id: `op-${i}`, kind: "site_action", target: `site-action:${String(e.tool).replace(/^website_/, "")}`, effect: "read", outcome }];
    if (e.kind === "remote_call") return [{ id: `op-${i}`, kind: "remote_agent", target: partner(String(e.peerOrigin), String(e.network)), effect: "write", outcome }];
    return [];
  });
}
