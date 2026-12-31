// @fabric/exec on the official runtime, unmodified, run in Node by the bench's browser shim,
// with a scripted model in place of the provider.
import { EXAMS } from "@fabric/core";
import { browserRuntime, examValidator, inspectArtifact, referentialIntegrity, RuntimeRegistry, runLifecycle, verifyReceipt } from "@fabric/exec";
import { expect, it } from "vitest";
// @ts-ignore: plain JavaScript module without types
import { Engine } from "../../../vendor/agentic-web/runtime/engine.js";
// @ts-ignore: plain JavaScript module without types
import { registerActions } from "../../../apps/web/public/site-actions.js";
import { installBrowserShim, ORIGIN, setUpstreamFetch } from "../src/harness.ts";

const KEY = "sk-exec-test-key";
const sse = (delta: any) => new Response(`data: ${JSON.stringify({ model: "scripted", choices: [{ index: 0, delta, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });

it("inspects, pins, runs, verifies and writes a receipt on the official runtime", async () => {
  installBrowserShim();
  const seen: string[] = [];
  setUpstreamFetch(async (_u: any, init?: any) => {
    const url = String(_u?.url ?? _u);
    seen.push(url + " " + (init?.headers?.Authorization ?? init?.headers?.authorization ?? ""));
    if (!url.endsWith("/chat/completions")) return new Response("not found", { status: 404 }); // the runtime probes the router's own manifest
    const body = JSON.parse(init.body);
    const tool = [...body.messages].reverse().find((m: any) => m.role === "tool");
    if (tool) {
      const { sku, unit_price_cents, supplier } = JSON.parse(tool.content).result;
      return sse({ content: JSON.stringify({ sku, unit_price_cents, supplier }) });
    }
    const name = body.tools.map((t: any) => t.function.name).find((n: string) => n.includes("lookup_part"));
    return sse({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name, arguments: JSON.stringify({ sku: "QK-12" }) } }] });
  });
  const adapter = browserRuntime({
    version: "2775370b5614", origin: ORIGIN + "/",
    createEngine: async (c) => new Engine({ originUrl: c.originUrl, byokKey: c.key, routerOverride: "https://router.test/v1", modelOverride: "scripted" }),
  });
  const registry = new RuntimeRegistry();
  registry.register(adapter);
  const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
  const run = await runLifecycle({
    manifestUrl: `${ORIGIN}/agent-manifest.json`, input: exam.prompt, registry, runtimeId: "oaw-browser", initiatingOrigin: ORIGIN,
    hooks: { credentials: { key: KEY }, register: (e) => registerActions({ register: (d: any) => e.actions.register({ base: e.top.base, network: e.top.network.name }, d) }) },
    validators: [examValidator(exam), referentialIntegrity],
  });
  expect(run.errors).toEqual([]);
  expect(run.result!.status).toBe("COMPLETED");
  expect(run.result!.provenance.operations.map((o) => o.kind)).toEqual(expect.arrayContaining(["model_call", "site_action"]));
  expect(run.verification!.technical_status).toBe("DETERMINISTICALLY_VERIFIED");
  expect((await verifyReceipt(JSON.parse(JSON.stringify(run.receipt)))).valid).toBe(true);
  // The key went only to the provider's chat endpoint.
  expect(seen.filter((h) => h.includes(KEY)).every((h) => h.startsWith("https://router.test/v1/chat/completions"))).toBe(true);
  expect(seen.filter((h) => h.includes("/chat/completions")).every((h) => h.includes(KEY))).toBe(true);
  expect(JSON.stringify(run.receipt)).not.toContain(KEY); // and nowhere in the record
  expect(adapter.cancel(run.execution_id).supported).toBe(false);
});

it("runs the network it was asked for, not the first one the manifest names", async () => {
  installBrowserShim();
  const offered: string[][] = [];
  setUpstreamFetch(async (_u: any, init?: any) => {
    if (!String(_u?.url ?? _u).endsWith("/chat/completions")) return new Response("not found", { status: 404 });
    offered.push(JSON.parse(init.body).tools.map((t: any) => t.function.name));
    return sse({ content: "hi" });
  });
  const tools = async (network: string) => {
    const registry = new RuntimeRegistry();
    registry.register(browserRuntime({ version: "t", origin: ORIGIN + "/", createEngine: async (c) => new Engine({ originUrl: c.originUrl, byokKey: c.key, routerOverride: "https://router.test/v1", modelOverride: "scripted" }) }));
    const run = await runLifecycle({ manifestUrl: `${ORIGIN}/agent-manifest.json`, network, input: "hello", registry, runtimeId: "oaw-browser", initiatingOrigin: ORIGIN, hooks: { credentials: { key: KEY } } });
    expect(run.result!.status).toBe("COMPLETED");
    return offered.pop()!.join(" ");
  };
  expect(await tools("fabric_bench")).toMatch(/ostrava/i);
  expect(await tools("fabric_desk")).not.toMatch(/ostrava/i); // the same assistant without the partner
});

it("a run in progress changes nothing that others read", async () => {
  installBrowserShim();
  let started!: () => void;
  const running = new Promise<void>((ok) => { started = ok; });
  let answer!: () => void;
  const held = new Promise<void>((ok) => { answer = ok; });
  setUpstreamFetch(async (_u: any) => {
    if (!String(_u?.url ?? _u).endsWith("/chat/completions")) return new Response("not found", { status: 404 });
    started();
    await held;
    return sse({ content: "hi" });
  });
  const manifestUrl = `${ORIGIN}/agent-manifest.json`;
  const before = await inspectArtifact(manifestUrl);
  const registry = new RuntimeRegistry();
  registry.register(browserRuntime({ version: "t", origin: ORIGIN + "/", createEngine: async (c) => new Engine({ originUrl: c.originUrl, byokKey: c.key, routerOverride: "https://router.test/v1", modelOverride: "scripted" }) }));
  const run = runLifecycle({ manifestUrl, network: "fabric_desk", input: "hello", registry, runtimeId: "oaw-browser", initiatingOrigin: ORIGIN, hooks: { credentials: { key: KEY } } });
  await running;
  const during = await inspectArtifact(manifestUrl);
  answer();
  await run;
  const seen = (i: typeof before) => i.networks.map((n) => [n.name, n.version]);
  expect(seen(during)).toEqual(seen(before));
  expect(during.manifest_hash).toBe(before.manifest_hash);
});

it("without a key, runs only where the site pays, and the receipt names that router and model", async () => {
  installBrowserShim();
  const real = globalThis.fetch;
  const seen: string[] = [];
  setUpstreamFetch(async (_u: any, init?: any) => { seen.push(`${String(_u?.url ?? _u)} ${init?.headers?.Authorization}`); return sse({ content: "hi" }); });
  const go = () => {
    const registry = new RuntimeRegistry();
    registry.register(browserRuntime({ version: "t", origin: ORIGIN + "/", createEngine: async (c) => new Engine({ originUrl: c.originUrl, byokKey: c.key, routerOverride: c.router, modelOverride: c.model }) }));
    return runLifecycle({ manifestUrl: `${ORIGIN}/agent-manifest.json`, input: "hello", registry, runtimeId: "oaw-browser", initiatingOrigin: ORIGIN, hooks: {} });
  };
  expect((await go()).errors[0].code).toBe("POLICY_DENIED");
  expect(seen).toEqual([]);
  globalThis.fetch = (async (input: any, init?: any) => {
    const res = await real(input, init);
    if (!String(input?.url ?? input).endsWith("/agent-manifest.json")) return res;
    const m = await res.json();
    return Response.json({ ...m, llm_router: { ...m.llm_router, base_url: "https://paid.test/v1", publisher_funded: true } });
  }) as typeof fetch;
  try {
    const run = await go();
    expect(run.errors).toEqual([]);
    expect(seen).toEqual(["https://paid.test/v1/chat/completions undefined"]);
    expect(run.result!.provenance).toMatchObject({ model: "gemini-3.5-flash-lite", operations: [expect.objectContaining({ target: "https://paid.test" })] });
  } finally { globalThis.fetch = real; }
});
