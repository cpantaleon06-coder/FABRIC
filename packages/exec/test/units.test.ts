import { describe, expect, it, vi } from "vitest";
import { canResume, canTransition, fabricError, RuntimeRegistry, runLifecycle, compatibilityReport, createEnvelope, evaluateCompatibility, inspectArtifact, MemoryStore, OperationError, recheckArtifact, requirementsOf, runOperation, validateCheckpoint, validateEnvelope, browserRuntime, directRuntime, peersOf, type Checkpoint } from "../src/index.ts";
import { readPublic, SITE, siteFetch } from "./helpers.ts";

const rt = browserRuntime({ version: "test", origin: SITE, createEngine: async () => ({}) }).inspect();

describe("compatibility", () => {
  it("names each outcome and what is missing or restricted", () => {
    expect(evaluateCompatibility([{ capability: "browser.execute", required: true, reason: "" }], rt).outcome).toBe("COMPATIBLE");
    const partner = evaluateCompatibility([{ capability: "browser.execute", required: true, reason: "" }, { capability: "http.origin", required: true, origins: ["http://localhost:4174"], reason: "partner" }], rt, null, [SITE.replace(/\/$/, ""), "http://localhost:4174"]);
    expect(partner.outcome).toBe("COMPATIBLE_WITH_RESTRICTIONS");
    expect(partner.restricted[0].capability).toBe("http.origin");
    expect(partner.security.length).toBe(1);
    const files = evaluateCompatibility([{ capability: "fs.local", required: true, reason: "reads files" }], rt);
    expect([files.outcome, files.missing[0].capability, files.feasible]).toEqual(["INCOMPATIBLE", "fs.local", false]);
    expect(evaluateCompatibility(null, rt).outcome).toBe("UNKNOWN");
    expect(evaluateCompatibility([{ capability: "teleport", required: true, reason: "" }], rt).unknown[0].capability).toBe("teleport");
    expect(compatibilityReport(files)).toContain("Missing: fs.local: reads files");
  });
  it("never calls another origin's network feasible, on either runtime, and still runs the site's own", async () => {
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch());
    const name = i.networks.find((n) => !n.dependencies.remote.length)!.name;
    for (const make of [(origin: string) => browserRuntime({ version: "t", origin, createEngine: async () => ({}) }), (origin: string) => directRuntime({ origin })]) {
      const away = evaluateCompatibility(requirementsOf(i, name), make("https://fabric.test/").inspect(), i.artifact_hash, peersOf(i));
      expect([away.outcome, away.feasible, away.missing[0].reason]).toEqual(["INCOMPATIBLE", false, "https://site.test is another origin: this runtime runs only the networks of https://fabric.test"]);
      expect(evaluateCompatibility(requirementsOf(i, name), make(SITE).inspect(), i.artifact_hash, peersOf(i)).feasible).toBe(true);
    }
  });
  it("never calls a network feasible when it calls an origin the runtime will refuse", () => {
    const reqs = [{ capability: "http.origin", required: true, origins: ["https://stranger.test"], reason: "partner" }];
    const outside = evaluateCompatibility(reqs, rt, null, ["https://fabric.test", "http://localhost:4174"]);
    expect([outside.outcome, outside.feasible, outside.missing[0].reason]).toEqual(["INCOMPATIBLE", false, expect.stringContaining("not in the site's allowed_peers")]);
    expect(evaluateCompatibility(reqs, rt).outcome).toBe("UNKNOWN"); // peers not given: not checked, never assumed
  });
});

describe("artifact inspection", () => {
  it("hashes the manifest, network and actions module, and derives requirements without running code", async () => {
    const calls: string[] = [];
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch({}, calls));
    expect(i.manifest_validation.ok).toBe(true);
    const n = i.networks[0];
    expect([n.name, n.front_man, n.validation.ok]).toEqual(["fabric_bench", "fabric_lead", true]);
    expect(n.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(n.dependencies.remote).toEqual(["http://localhost:4174/ostrava_belts"]);
    expect(i.actions.module_hash).toMatch(/^sha256:/);
    expect(calls.some((c) => c.endsWith("site-actions.js"))).toBe(true); // fetched as text, hashed, never imported
    expect(requirementsOf(i, "fabric_bench")!.map((r) => r.capability)).toEqual(["network.execute", "site.actions", "http.origin"]);
  });
  it("detects a change after inspection", async () => {
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch());
    expect((await recheckArtifact(i, siteFetch())).changed).toBe(false);
    const edited = readPublic("site-actions.js") + "\n// changed";
    const r = await recheckArtifact(i, siteFetch({ "site-actions.js": edited }));
    expect([r.changed, r.changes]).toEqual([true, ["actions module"]]);
  });
  it("flags plain HTTP origins and origins outside allowed_peers", async () => {
    const net = JSON.parse(readPublic("fabric_bench.network.json"));
    net.tools[0].tools.push("http://evil.example/agent");
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch({ "fabric_bench.network.json": JSON.stringify(net) }));
    expect(i.networks[0].validation.errors).toContain("http://evil.example/agent is not HTTPS");
    expect(i.networks[0].validation.warnings.join()).toContain("http://evil.example is not in allowed_peers");
    expect(requirementsOf(i, "fabric_bench")).toBeNull();
  });
});

describe("envelope", () => {
  it("holds what identifies the run and refuses secrets, private context and expiry", async () => {
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch());
    const e = createEnvelope({ inspection: i, network: "fabric_bench", runtime: { id: rt.id, version: rt.version }, capabilities: requirementsOf(i, "fabric_bench")!, initiating_origin: SITE });
    expect(validateEnvelope(e, { secrets: ["sk-secret"] })).toEqual({ ok: true, errors: [] });
    expect(e.constraints.consent_required_for).toEqual(["http://localhost:4174"]);
    expect(validateEnvelope({ ...e, api_key: "x" }).errors[0]).toContain("api_key");
    expect(validateEnvelope({ ...e, note: "sk-secret" }, { secrets: ["sk-secret"] }).ok).toBe(false);
    expect(validateEnvelope({ ...e, limits: { history: [] } }).ok).toBe(false);
    expect(validateEnvelope(e, { now: Date.parse(e.expires_at) + 1 }).errors).toContain("expired");
  });
});

describe("execution state", () => {
  const cp: Checkpoint = { schema_version: 1, execution_id: "x", stage: "tools", status: "PAUSED", completed: [], pending: [], artifact_refs: [], result_refs: [], runtime: { id: "oaw-browser", version: "test" }, created_at: new Date().toISOString() };
  it("allows only legal transitions", () => {
    expect(canTransition("RUNNING", "COMPLETED")).toBe(true);
    expect(canTransition("COMPLETED", "RUNNING")).toBe(false);
    expect(canTransition("NOT_STARTED", "COMPLETED")).toBe(false);
  });
  it("validates checkpoints and refuses resume the runtime cannot honour", () => {
    expect(validateCheckpoint(cp).ok).toBe(true);
    expect(validateCheckpoint({ ...cp, schema_version: 2 }).ok).toBe(false);
    expect(validateCheckpoint({ ...cp, messages: [] }).ok).toBe(false);
    expect(canResume({ schema_version: 1 } as any, rt)).toMatchObject({ ok: false, reasons: expect.arrayContaining(["missing runtime"]) }); // reasons, not a crash
    expect(canResume({ ...cp, pending: [null] } as any, rt)).toMatchObject({ ok: false, reasons: expect.arrayContaining(["every operation must be an object"]) });
    expect(validateCheckpoint({ ...cp, completed: { a: 1 } }).errors).toContain("completed and pending must be lists");
    const r = canResume({ ...cp, runtime: { id: "other", version: "1" }, pending: [{ id: "book", idempotency_key: "k", kind: "remote_agent", effect: "write", outcome: "unknown" }] }, rt);
    expect(r.ok).toBe(false);
    expect(r.reasons.join("|")).toMatch(/cannot resume.*migration from other.*reconcile first: book/);
  });
});

describe("error reports", () => {
  it("survive a caught error whose code is not Fabric's, such as a DOMException's number", () => {
    expect(fabricError(18 as any, "insecure context", { origin: "t" })).toMatchObject({ code: "EXECUTION_ERROR", recovery: { action: "retry" } });
    expect(fabricError("ECONNREFUSED" as any, "refused", { origin: "t" }).code).toBe("EXECUTION_ERROR");
    expect(fabricError("toString" as any, "x", { origin: "t" }).code).toBe("EXECUTION_ERROR"); // not an inherited property either
  });
  it("let a lifecycle that meets such an error still record a failed run", async () => {
    const registry = new RuntimeRegistry();
    const crash = Object.assign(new Error("crypto unavailable"), { code: 18 });
    registry.register({ ...browserRuntime({ version: "t", origin: SITE, createEngine: async () => ({}) }), prepare: async () => { throw crash; } });
    const run = await runLifecycle({ manifestUrl: SITE + "agent-manifest.json", input: "hi", registry, runtimeId: "oaw-browser", initiatingOrigin: SITE, hooks: {}, fetch: siteFetch() });
    expect(run.errors.at(-1)).toMatchObject({ code: "EXECUTION_ERROR", description: "crypto unavailable" });
    expect(run.result!.status).toBe("FAILED");
  });
});

describe("reliability", () => {
  it("retries reads with backoff, never retries writes, and never repeats a confirmed or unknown operation", async () => {
    const store = new MemoryStore();
    const sleep = vi.fn(async () => {});
    let n = 0;
    const read = await runOperation({ key: "r1", effect: "read", store, sleep, retry: { max: 3, baseMs: 100 }, fn: async () => { if (++n < 3) throw new OperationError("NETWORK_UNAVAILABLE", "busy"); return "ok"; } });
    expect([read.status, read.attempts, sleep.mock.calls.map((c: any) => c[0])]).toEqual(["confirmed", 3, [100, 200]]);
    expect((await runOperation({ key: "r1", effect: "read", store, fn: async () => "again" })).status).toBe("duplicate");
    let writes = 0;
    const w = await runOperation({ key: "w1", effect: "write", store, sleep, fn: async () => { writes++; throw new OperationError("NETWORK_UNAVAILABLE", "busy"); } });
    expect([w.status, writes, w.semantics]).toEqual(["failed", 1, "at-most-once"]);
    const lost = await runOperation({ key: "w2", effect: "write", store, fn: async () => { throw new OperationError("UNKNOWN_OUTCOME", "connection dropped after send"); } });
    expect(lost.status).toBe("unknown");
    const again = await runOperation({ key: "w2", effect: "write", store, fn: async () => { writes++; return "booked twice"; } });
    expect([again.status, again.error?.code, writes]).toEqual(["unknown", "UNKNOWN_OUTCOME", 1]);
    const rec = await runOperation({ key: "w2", effect: "write", store, fn: async () => "no", reconcile: async () => ({ happened: true, result: "booking B-7" }) });
    expect([rec.status, rec.result]).toEqual(["confirmed", "booking B-7"]);
  });

  it("keeps a write that failed without saying how as unknown, so it is never repeated blindly", async () => {
    const store = new MemoryStore();
    let writes = 0;
    const first = await runOperation({ key: "w3", effect: "write", store, fn: async () => { writes++; throw new Error("response body was not JSON"); } });
    expect([first.status, first.error?.code]).toEqual(["unknown", "UNKNOWN_OUTCOME"]);
    const second = await runOperation({ key: "w3", effect: "write", store, fn: async () => { writes++; return "booked twice"; } });
    expect([second.status, writes]).toEqual(["unknown", 1]);
    let reads = 0; // a read may be repeated: it has no effect
    const read = await runOperation({ key: "r3", effect: "read", store, retry: { max: 2, baseMs: 0 }, sleep: async () => {}, fn: async () => { if (++reads < 2) throw new Error("glitch"); return "ok"; } });
    expect([read.status, reads]).toEqual(["confirmed", 2]);
  });
});
