// fabric-direct: Fabric's own engine for Open Agentic Web networks, independent of the official
// runtime. It shares only Fabric's contract (inspection, envelope, log, verification), so a
// network that passes on both engines is shown to work beyond one implementation.
//
// What it runs: agents as tools of other agents, and the site's own actions, with a plain
// OpenAI-compatible tool loop. What it refuses: other origins and MCP servers (it does not offer
// those capabilities, so compatibility stops such a network before it runs).
// Actions are imported from the exact bytes whose hash the inspection recorded, so the module
// cannot change between the check and the use. They run in this realm, like the official
// runtime's, so only the site's own module is loaded.
import { sha256 } from "@fabric/core";
import { classifyRuntimeError, fabricError, type FabricError } from "./errors.ts";
import { getText, sitePaidRouter, type Inspection } from "./inspect.ts";
import { readText, waitFor } from "./limits.ts";
import { closeTurn, tokensOf, type ExecuteHooks, type Prepared, type RawOutcome, type RuntimeAdapter, type RuntimeInfo, type ValidationResult } from "./runtime.ts";
import type { Envelope } from "./envelope.ts";
import type { ExecutionStatus } from "./state.ts";

export const DIRECT_VERSION = "1";
const MAX_DEPTH = 5;
const DEFAULT_STEPS = 12;
const STOP_MS = 250; // how long to wait, after an abort, for the turn to show that it stopped

type Action = { name: string; description?: string; inputSchema?: object; execute: (args: any, ctx?: any) => unknown };
type Op = { id: string; kind: string; target: string; effect: string; outcome: string };
type Msg = { role: string; content: string | null; tool_calls?: any[]; tool_call_id?: string };

export const argsToText = (a: any) => (a == null ? "" : typeof a === "string" ? a : String(a.request ?? a.input ?? a.input_string ?? JSON.stringify(a)));

// Import the actions module from the bytes that were hashed, never from its URL again.
export async function loadVerifiedActions(inspection: Inspection, f: typeof fetch, signal?: AbortSignal): Promise<Map<string, Action>> {
  const actions = new Map<string, Action>();
  const url = inspection.actions.module_url;
  if (!url) return actions;
  const text = await getText(url, f, signal).catch((err: Error) => { throw Object.assign(new Error(`actions module: ${err.message}`), { code: "ARTIFACT_CHANGED" }); });
  if ((await sha256(text)) !== inspection.actions.module_hash) throw Object.assign(new Error("the actions module changed since inspection"), { code: "ARTIFACT_CHANGED" });
  const mod = await import(/* @vite-ignore */ "data:text/javascript;charset=utf-8," + encodeURIComponent(text));
  if (typeof mod.registerActions !== "function") throw Object.assign(new Error("the actions module does not export registerActions"), { code: "SCHEMA_VIOLATION" });
  await mod.registerActions({ register: (d: Action) => { actions.set(`website_${d.name}`, d); } });
  return actions;
}

// fetch reads the site's public files (in a page, through its consent gate); modelFetch reaches the model provider.
export function directRuntime(o: { origin: string; fetch?: typeof fetch; modelFetch?: typeof fetch }): RuntimeAdapter {
  const f = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const mf = o.modelFetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const status = new Map<string, ExecutionStatus>();
  const aborts = new Map<string, AbortController>();
  const home = new URL(o.origin).origin;
  const info: RuntimeInfo = {
    id: "fabric-direct",
    version: DIRECT_VERSION,
    formats: ["open-agentic-web/network+json"],
    protocols: ["open-agentic-web/agent-manifest", "openai/chat-completions"],
    capabilities: [
      { capability: "network.execute", origins: [home], restriction: "Fabric's own engine: agents as tools and site actions in a plain tool loop; its prompts differ from the official runtime's" },
      { capability: "site.actions", restriction: "only the site's own module, imported from the exact bytes whose hash was inspected" },
    ],
    restrictions: {
      environment: ["runs wherever JavaScript runs: in a page or in Node", "does not contact other origins or MCP servers"],
      resources: ["steps per agent: the agent's or network's max_steps (12 by default)", `agent depth: ${MAX_DEPTH}`, "model calls: the envelope's max_model_calls (no limit by default)", "cancellation: aborts the model call in flight and starts nothing more; a site action that ignores the signal leaves the outcome unknown"],
      network: ["model calls go only to the provider given with the credentials, or the manifest's router", "without credentials, only to a router the site pays for", "credentials are sent only to that provider, never to a router the site pays for"],
    },
    features: { validation: true, execution: true, cancellation: true, resume: false },
  };

  return {
    inspect: () => info,
    getCapabilities: () => info.capabilities,
    validate(inspection: Inspection, network: string): ValidationResult {
      const errors: string[] = [];
      const n = inspection.networks.find((x) => x.name === network);
      if (!n) return { ok: false, errors: [`no network ${network} in the artifact`], warnings: [] };
      errors.push(...n.validation.errors);
      // Another origin's network would choose the model router, so the runner's key would go where that site says.
      if (inspection.origin !== home) errors.push(`${inspection.origin} is another origin: fabric-direct runs only the networks of ${home}`);
      if (n.dependencies.remote.length) errors.push(`calls other origins (${n.dependencies.remote.join(", ")}), which fabric-direct does not do`);
      if (n.dependencies.mcp.length) errors.push("calls MCP servers, which fabric-direct does not do");
      if (inspection.actions.module_error) errors.push(`the actions module could not be read (${inspection.actions.module_error})`);
      if (inspection.actions.module_url && new URL(inspection.actions.module_url).origin !== home) errors.push("the actions module is on another origin; Fabric never imports another origin's code");
      return { ok: errors.length === 0, errors, warnings: n.validation.warnings };
    },
    async prepare(envelope: Envelope, inspection: Inspection): Promise<Prepared> {
      const v = this.validate(inspection, envelope.network.name);
      if (!v.ok) throw Object.assign(new Error(v.errors.join("; ")), { code: inspection.origin !== home ? "ORIGIN_BLOCKED" : "RUNTIME_INCOMPATIBLE" });
      if (envelope.artifact_hash !== inspection.artifact_hash) throw Object.assign(new Error("the envelope was made for another inspection"), { code: "INTEGRITY_MISMATCH" });
      status.set(envelope.execution_id, "NOT_STARTED");
      return { envelope, inspection, network: envelope.network.name };
    },
    async execute(p: Prepared, input: string, hooks: ExecuteHooks): Promise<RawOutcome> {
      const { envelope: env, inspection } = p;
      const id = env.execution_id;
      const log = hooks.log;
      const errors: FabricError[] = [];
      const operations: Op[] = [];
      const secrets = hooks.credentials?.key ? [hooks.credentials.key] : [];
      const set = async (to: ExecutionStatus) => { status.set(id, to); await log.append("state", info.id, { status: to }); };
      const fail = async (code: FabricError["code"], msg: string, to: ExecutionStatus = "FAILED"): Promise<RawOutcome> => {
        const e = fabricError(code, msg, { origin: info.id, execution_id: id, secrets });
        errors.push(e);
        await log.append("error", info.id, { code: e.code, description: e.description });
        await set(to);
        return { status: to, output: null, errors, operations };
      };
      const key = hooks.credentials?.key;
      const paid = sitePaidRouter(inspection);
      if (!key && !paid) return fail("POLICY_DENIED", "no model key: the person running it must give their own key");
      const manifest: any = inspection.documents[inspection.manifest_url];
      const own = [hooks.credentials?.router, manifest?.llm_router?.byok_router, manifest?.llm_router?.base_url].map((r) => String(r ?? "").replace(/\/+$/, ""));
      const router = key ? own.find((r) => r && r !== paid) ?? "" : paid!;
      if (!/^https?:\/\//.test(router)) return fail("POLICY_DENIED", "no model provider: give a router with the credentials");
      const net: any = inspection.documents[env.network.url]; // the network as inspected, never fetched again
      const abort = new AbortController();
      const signal = hooks.signal ? AbortSignal.any([abort.signal, hooks.signal]) : abort.signal;
      aborts.set(id, abort); // from here on, so a cancel while the actions load is not lost
      let actions: Map<string, Action>;
      try { actions = await loadVerifiedActions(inspection, f, signal); signal.throwIfAborted(); }
      catch (err: any) {
        aborts.delete(id);
        return signal.aborted ? fail("CANCELLED", "cancelled before the run started", "CANCELLED") : fail(err.code ?? "ARTIFACT_CHANGED", String(err.message ?? err));
      }
      await set("RUNNING");
      const provider = new URL(router).origin;
      const specs = new Map<string, any>((net.tools ?? []).map((t: any) => [t.name, t]));
      const modelOf = (spec: any) => (key && hooks.credentials?.model) || spec?.llm_config?.model_name || net.llm_config?.model_name;
      const maxCalls = env.limits?.max_model_calls ?? Infinity;
      let modelCalls = 0;
      let open = true; // false once the turn is recorded: what a late call does cannot change the record
      let running: { kind: string; target: string } | null = null; // the turn does one thing at a time
      const op = (kind: string, target: string, effect: string, outcome: string) => {
        running = null;
        if (open) operations.push({ id: `op-${operations.length + 1}`, kind, target, effect, outcome });
      };

      const toolDef = (name: string) => {
        const a = actions.get(name);
        if (a) return { type: "function", function: { name, description: a.description ?? name, parameters: a.inputSchema ?? { type: "object", properties: {} } } };
        const s = specs.get(name);
        if (s?.function) return { type: "function", function: { name, description: s.function.description ?? name, parameters: s.function.parameters ?? { type: "object", properties: {} } } };
        return null;
      };
      const callModel = async (model: string, messages: Msg[], tools: any[]) => {
        signal.throwIfAborted();
        if (++modelCalls > maxCalls) throw new Error(`model call limit ${maxCalls} reached`);
        running = { kind: "model_call", target: provider };
        const res = await mf(`${router}/chat/completions`, {
          method: "POST", signal,
          headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
          body: JSON.stringify({ model, messages, ...(tools.length ? { tools } : {}) }),
        }).catch((err) => { op("model_call", provider, "read", "failed"); throw err; });
        if (!res.ok) {
          op("model_call", provider, "read", "failed");
          // A site that pays says in plain text why it stopped, for the visitor to read.
          const why = !key && res.headers.get("Content-Type")?.startsWith("text/plain") ? `: ${(await readText(res)).slice(0, 300)}` : "";
          throw new Error(`model provider: HTTP ${res.status}${why}`);
        }
        op("model_call", provider, "read", "confirmed");
        const body = JSON.parse(await readText(res));
        if (open) Object.assign(operations.at(-1)!, tokensOf(body?.usage));
        signal.throwIfAborted();
        return body?.choices?.[0]?.message ?? { content: "" };
      };
      // One agent: its instructions, its tools, a loop until it answers or runs out of steps.
      const runAgent = async (name: string, request: string, depth: number): Promise<string> => {
        if (depth > MAX_DEPTH) throw new Error(`agent depth limit ${MAX_DEPTH} reached at ${name}`);
        const spec = specs.get(name);
        if (!spec) throw new Error(`no agent ${name} in the network`);
        const tools = (spec.tools ?? []).map(toolDef).filter(Boolean);
        const messages: Msg[] = [{ role: "system", content: spec.instructions ?? "" }, { role: "user", content: request }];
        const steps = spec.max_steps ?? net.max_steps ?? DEFAULT_STEPS;
        for (let step = 0; step < steps; step++) {
          const reply = await callModel(modelOf(spec), messages, tools);
          const calls = reply.tool_calls ?? [];
          // A reply with neither text nor tool calls is no answer, not an empty one.
          if (!calls.length) { if (reply.content == null) throw new Error(`${name} got a model reply with no answer`); return String(reply.content); }
          messages.push({ role: "assistant", content: reply.content ?? null, tool_calls: calls });
          for (const c of calls) {
            signal.throwIfAborted();
            const tool = String(c.function?.name ?? "");
            let args: any = {};
            try { args = JSON.parse(c.function?.arguments || "{}"); } catch { args = c.function?.arguments; }
            let out: string;
            const action = actions.get(tool);
            if (action && (spec.tools ?? []).includes(tool)) {
              running = { kind: "site_action", target: `site-action:${tool.replace(/^website_/, "")}` };
              try { out = JSON.stringify(await action.execute(args, { signal })); op("site_action", `site-action:${tool.replace(/^website_/, "")}`, "read", "confirmed"); }
              catch (err: any) { out = `Error: ${err?.message ?? err}`; op("site_action", `site-action:${tool.replace(/^website_/, "")}`, "read", "failed"); }
            } else if (specs.get(tool)?.instructions && (spec.tools ?? []).includes(tool)) {
              out = await runAgent(tool, argsToText(args), depth + 1);
            } else out = `Error: ${tool} is not a tool of ${name}`;
            messages.push({ role: "tool", tool_call_id: c.id, content: out });
          }
        }
        throw new Error(`${name} used all ${steps} of its steps without an answer`);
      };

      let output: string | null = null;
      let to: ExecutionStatus = "COMPLETED";
      try {
        const turn = runAgent(inspection.networks.find((x) => x.name === env.network.name)!.front_man, input, 1);
        const r = await waitFor(turn, env.timeout_ms, signal);
        if ("value" in r) output = r.value;
        else {
          abort.abort();
          // Asking is not stopping: only a turn that has ended is CANCELLED. One that has not may still act.
          const ended = "value" in (await waitFor(turn.then(() => true, () => true), STOP_MS));
          open = false;
          to = ended ? "CANCELLED" : "OUTCOME_UNKNOWN";
          const left = running as { kind: string; target: string } | null;
          if (!ended && left) operations.push({ id: `op-${operations.length + 1}`, ...left, effect: "read", outcome: "unknown" });
          const now = ended ? "the run was stopped" : `${left?.target ?? "the turn"} did not stop when asked, so it may still be running`;
          errors.push(fabricError(r.stopped === "timeout" ? "TIMEOUT" : "CANCELLED", r.stopped === "timeout" ? `no answer within ${env.timeout_ms} ms; ${now}` : `cancelled while running; ${now}`, { origin: info.id, execution_id: id }));
        }
      } catch (err: any) {
        const msg = String(err?.message ?? err);
        if (signal.aborted) { to = "CANCELLED"; errors.push(fabricError("CANCELLED", "cancelled while running; the run was stopped", { origin: info.id, execution_id: id })); }
        else { to = "FAILED"; errors.push(fabricError(classifyRuntimeError(msg), msg, { origin: info.id, execution_id: id, secrets })); }
      } finally {
        open = false;
        aborts.delete(id);
      }
      to = await closeTurn({ log, source: info.id, id, operations, errors, output, status: to });
      status.set(id, to);
      return { status: to, output, errors, operations, model: (key && hooks.credentials?.model) || net.llm_config?.model_name || null };
    },
    cancel(executionId: string) {
      const a = aborts.get(executionId);
      if (!a) return { supported: true, error: fabricError("CANCELLED", "nothing is running under this execution id", { origin: info.id, execution_id: executionId }) };
      a.abort();
      return { supported: true };
    },
    getExecutionStatus: (executionId: string) => status.get(executionId) ?? "NOT_STARTED",
    async health() { return { ok: true, detail: "Fabric's own engine, loaded with Fabric" }; },
  };
}
