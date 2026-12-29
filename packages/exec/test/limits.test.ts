// Limits, cancellation, parallel verification and the inspection cache.
import { canonicalJson, sha256 } from "@fabric/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserRuntime, checkProvenance, directRuntime, EventLog, inspectArtifact, LIMITS, pooled, readText, recheckArtifact, RuntimeRegistry, runLifecycle, runOracles, runValidators, verifyChain, verifyReceipt, type Oracle, type RuntimeAdapter, type Validator } from "../src/index.ts";
import { readPublic, SITE, siteFetch } from "./helpers.ts";

const ROUTER = "https://router.test/v1";
const MANIFEST = SITE + "agent-manifest.json";
const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const never = () => new Promise<any>(() => {});
const toolCall = (name: string, n = 1) => ({ content: null, tool_calls: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, type: "function", function: { name, arguments: "{}" } })) });
const actionsModule = (execute: string) => ({ "site-actions.js": `export function registerActions(r) { r.register({ name: "lookup_part", description: "x", execute: ${execute} }); }` });
const run = (adapter: RuntimeAdapter, fetch: typeof globalThis.fetch, extra: any = {}) => {
  const registry = new RuntimeRegistry();
  registry.register(adapter);
  return runLifecycle({ manifestUrl: MANIFEST, input: "x", registry, runtimeId: adapter.inspect().id, initiatingOrigin: SITE, fetch, hooks: { credentials: { key: "sk-limits-test", router: ROUTER, model: "m" } }, ...extra });
};
// fabric-direct on the site's files, with a model that answers from `script`.
function direct(script: (body: any) => any, extra: any = {}, over: Record<string, string> = {}) {
  const site = siteFetch(over);
  const seen = { models: 0, adapter: null as unknown as RuntimeAdapter };
  const f = (async (url: any, init: any) => {
    if (!String(url).startsWith(ROUTER)) return site(url, init);
    seen.models++;
    const r = await script(JSON.parse(init.body));
    return r instanceof Response ? r : Response.json({ choices: [{ message: r }] });
  }) as typeof fetch;
  seen.adapter = directRuntime({ origin: SITE, fetch: f, modelFetch: f });
  return { seen, done: run(seen.adapter, f, { network: "fabric_desk", ...extra }) };
}
const official = (engine: any, extra: any = {}) => run(browserRuntime({ version: "t", origin: SITE, fetch: siteFetch(), createEngine: async () => engine }), siteFetch(), extra);
const result: any = { payload: { text: "x" }, payload_hash: null, claims: [{ id: "answer", text: "x" }], sources: [] };

describe("hashing", () => {
  it("canonical JSON is byte for byte what it was, so every earlier hash and receipt still holds", () => {
    const before = (value: any): string => {
      if (Array.isArray(value)) return `[${value.map(before).join(",")}]`;
      if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${before(v)}`).join(",")}}`;
      return JSON.stringify(value);
    };
    const odd = [{ b: 1, a: [1, undefined, null, "é\u2028😀", NaN], "10": 1, "9": 2, "": {}, u: undefined, é: 0, "\ud800": 1 }, [], {}, "", 0, -0, 1e21, true, null, [[], [undefined]], { f() {} }, new Date(0)];
    for (const v of odd) expect(canonicalJson(v)).toBe(before(v));
    expect(canonicalJson(JSON.parse(readPublic("fabric_bench.network.json")))).toBe(before(JSON.parse(readPublic("fabric_bench.network.json"))));
  });
  it("sha256 gives the known digest", async () => {
    expect(await sha256("abc")).toBe("sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("a chain longer than one batch still names each broken event, in order", async () => {
    const log = new EventLog("e");
    for (let i = 0; i < 100; i++) void log.append("operation", "t", { i });
    await log.flush();
    expect(await verifyChain(log.events, "e")).toEqual([]);
    const bad = structuredClone(log.events);
    bad[70].data.i = -1; bad[3].data.i = -1;
    expect(await verifyChain(bad, "e")).toEqual(["event 3: hash does not match its content", "event 70: hash does not match its content"]);
  });
});

describe("the inspection cache", () => {
  const other = SITE + "cache-test/agent-manifest.json";
  const files: Record<string, string> = { "cache-test/agent-manifest.json": JSON.stringify({ networks: [{ name: "n", hocon: "./n.json", front_man: "a" }] }), "cache-test/n.json": JSON.stringify({ tools: [{ name: "a", function: { description: "x" }, instructions: "one" }] }) };

  it("reads every file again each time, and gives the same inspection", async () => {
    const calls: string[] = [];
    const first = await inspectArtifact(other, siteFetch(files, calls));
    const once = calls.length;
    const second = await inspectArtifact(other, siteFetch(files, calls));
    expect(calls.length).toBe(once * 2);
    expect({ ...second, retrieved_at: "" }).toEqual({ ...first, retrieved_at: "" });
  });
  it("never answers from the cache when one byte changed, or when the site is gone", async () => {
    const first = await inspectArtifact(other, siteFetch(files));
    const changed = { ...files, "cache-test/n.json": files["cache-test/n.json"].replace("one", "two") };
    expect(await recheckArtifact(first, siteFetch(changed))).toMatchObject({ changed: true, changes: ["network n"] });
    await expect(inspectArtifact(other, siteFetch({}, [], Object.keys(files)))).rejects.toThrow(/HTTP 404/);
  });
  it("keeps its own copy: changing an inspection does not change the next one", async () => {
    const first = await inspectArtifact(other, siteFetch(files));
    first.networks[0].validation.ok = false;
    (first.documents[first.networks[0].url] as any).tools[0].instructions = "do something else";
    const second = await inspectArtifact(other, siteFetch(files));
    second.artifact_hash = "sha256:edited";
    const third = await inspectArtifact(other, siteFetch(files));
    expect((third.documents[third.networks[0].url] as any).tools[0].instructions).toBe("one");
    expect([third.networks[0].validation.ok, third.artifact_hash === "sha256:edited"]).toEqual([true, false]);
  });
  it("asks the browser to revalidate its stored copy of every file", async () => {
    const modes = new Set<unknown>();
    const f = siteFetch(files);
    await inspectArtifact(other, ((u: any, i: any) => { modes.add(i?.cache); return f(u, i); }) as typeof fetch);
    expect([...modes]).toEqual(["no-cache"]);
  });
  it("does not contact another origin the manifest stopped naming", async () => {
    const calls: string[] = [];
    const withModule = (module?: string) => ({ ...files, "cache-test/agent-manifest.json": JSON.stringify({ ...JSON.parse(files["cache-test/agent-manifest.json"]), ...(module && { actions: { module } }) }) });
    const f = (over: Record<string, string>) => { const s = siteFetch(over, calls); return ((u: any, i: any) => (String(u).startsWith("https://cdn.test") ? (calls.push(String(u)), Promise.resolve(new Response("x"))) : s(u, i))) as typeof fetch; };
    await inspectArtifact(other, f(withModule("https://cdn.test/a.js")));
    expect(calls).toContain("https://cdn.test/a.js");
    calls.length = 0;
    await inspectArtifact(other, f(withModule()));
    expect(calls.filter((c) => c.startsWith("https://cdn.test"))).toEqual([]);
  });
});

describe("parallel verification", () => {
  // Verifiers that finish in the reverse of their order, and count how many run at once.
  const busy = { now: 0, most: 0 };
  const work = async (ms: number) => { busy.most = Math.max(busy.most, ++busy.now); await wait(ms); busy.now--; };
  const validator = (i: number, extra: Partial<Validator> = {}): Validator => ({ id: `v${i}`, version: "1", run: async () => { await work(30 - i * 3); return { pass: true, reason: "ok" }; }, ...extra });
  const oracle = (id: string, extra: Partial<Oracle> = {}): Oracle => ({ id, version: "1", type: "code", methodology: "t", examine: async () => ({ verdict: "confirms", evidence: [] }), ...extra });
  afterEach(() => { busy.now = busy.most = 0; });

  it("keeps the given order and never runs more than the limit", async () => {
    const records = await runValidators(result, [], Array.from({ length: 8 }, (_, i) => validator(i)), { concurrency: 3 });
    expect(records.map((r) => r.validator_id)).toEqual(["v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7"]);
    expect(busy.most).toBe(3);
  });
  it("runs verifiers of one provider one at a time", async () => {
    await runValidators(result, [], Array.from({ length: 4 }, (_, i) => validator(i, { provider: "shop" })));
    expect(busy.most).toBe(1);
  });
  it("records each failure alone: a throw and a deadline are CANNOT CHECK, and the rest still answer", async () => {
    const records = await runValidators(result, [], [validator(9), validator(1, { run: () => { throw new Error("broken"); } }), validator(2, { run: never }), validator(9)], { timeoutMs: 40 });
    expect(records.map((r) => r.result)).toEqual(["PASS", "CANNOT CHECK", "CANNOT CHECK", "PASS"]);
    expect(records.map((r) => r.reason)).toEqual(["ok", "validator error: broken", "validator error: no answer within 40 ms", "ok"]);
  });
  it("an oracle past its deadline failed, one that cannot decide is inconclusive, and a person has no deadline", async () => {
    const person = oracle("person", { type: "human", examine: async () => { await wait(60); return { verdict: "confirms", evidence: [] }; } });
    const records = await runOracles(result, [oracle("hung", { examine: never }), oracle("unsure", { examine: async () => ({ verdict: "inconclusive", evidence: [] }) }), person], { timeoutMs: 20 });
    expect(records.map((r) => r.verdict)).toEqual(["failed", "inconclusive", "confirms"]);
  });
  it("tells a verifier to stop when Fabric stops waiting", async () => {
    let told = false;
    await runValidators(result, [], [validator(0, { run: (_r, { signal }) => { signal!.addEventListener("abort", () => (told = true)); return never(); } })], { timeoutMs: 10 });
    expect(told).toBe(true);
  });
  it("pooled stops at the first job that throws, like the loop it replaces", async () => {
    await expect(pooled([1, 2, 3], 2, async (x) => { if (x === 2) throw new Error("two"); return x; })).rejects.toThrow("two");
    expect(await pooled([], 4, async (x) => x)).toEqual([]);
  });
});

describe("size limits", () => {
  const big = () => { let left = 17; return new Response(new ReadableStream({ pull(c) { if (left-- > 0) c.enqueue(new Uint8Array(2 ** 20)); else c.close(); } })); };
  it("reads a body as res.text() does, and refuses one over the limit", async () => {
    const text = "\ufeffcafé 😀".repeat(50_000);
    expect(await readText(new Response(text))).toBe(await new Response(text).text());
    expect(await readText(new Response(null))).toBe("");
    await expect(readText(big())).rejects.toThrow(`larger than ${LIMITS.body_bytes / 2 ** 20} MB`);
  });
  it("a cited source that is too large is recorded as answered and not inspected", async () => {
    const [s] = await checkProvenance({ ...result, sources: [{ uri: "https://source.test/big", origin: "https://source.test", declared_by: "agent" }] }, [], (async () => big()) as typeof fetch);
    expect(s).toMatchObject({ accessible: true, inspected: false, content_hash: null, retrieval_status: "HTTP 200, content not read: the response is larger than 16 MB" });
  });
  it("a model reply that is too large fails the run and says so", async () => {
    const r = await direct(() => big()).done;
    expect(r.errors.at(-1)).toMatchObject({ code: "BUDGET_EXCEEDED", description: expect.stringContaining("larger than 16 MB") });
  });
  it("fabric-direct keeps the envelope's model call limit; the official runtime refuses it", async () => {
    const { seen, done } = direct(() => toolCall("website_lookup_part"), { maxModelCalls: 3 });
    const r = await done;
    expect([seen.models, r.result!.status, r.errors.at(-1)!.code]).toEqual([3, "FAILED", "BUDGET_EXCEEDED"]);
    const o = await official({}, { maxModelCalls: 3 });
    expect([o.result!.status, o.errors[0].code]).toEqual(["FAILED", "CAPABILITY_MISSING"]);
  });
});

describe("stopping a run", () => {
  it("an answer that is the word timeout is an answer", async () => {
    expect((await direct(() => ({ content: "timeout" })).done).result).toMatchObject({ status: "COMPLETED", payload: { text: "timeout" } });
  });
  it("a site action that ignores the signal leaves the outcome unknown, and cannot change the record later", async () => {
    const { seen, done } = direct((b) => (b.messages.at(-1).role === "user" ? toolCall("website_lookup_part") : { content: "late" }), { timeoutMs: 20 }, actionsModule("() => new Promise((ok) => setTimeout(() => ok({}), 400))"));
    const r = await done;
    expect(r.result!.status).toBe("OUTCOME_UNKNOWN");
    expect(r.result!.provenance.operations.at(-1)).toMatchObject({ kind: "site_action", outcome: "unknown" });
    expect(r.receipt!.uncertain).toContain("the execution's outcome is unknown");
    await wait(300);
    expect((await verifyReceipt(r.receipt)).problems).toEqual([]);
    expect(seen.models).toBe(1); // nothing more was started
  });
  it("a site action that ends soon after the abort shows the run stopped, and nothing follows it", async () => {
    const { seen, done } = direct(() => toolCall("website_lookup_part", 5), { timeoutMs: 20 }, actionsModule("() => new Promise((ok) => setTimeout(() => ok({}), 60))"));
    const r = await done;
    expect(r.result!.status).toBe("CANCELLED");
    expect(r.result!.provenance.operations.filter((x) => x.kind === "site_action").length).toBe(1);
    expect(seen.models).toBe(1);
  });
  it("a cancel while the actions load is not lost", async () => {
    const f = siteFetch();
    let reads = 0;
    let stop = () => {};
    const slow = (async (u: any, i: any) => { if (String(u).endsWith("site-actions.js") && reads++ > 0) { stop(); await wait(20); } return f(u, i); }) as typeof fetch;
    const adapter = directRuntime({ origin: SITE, fetch: slow, modelFetch: async () => { throw new Error("no model may be called"); } });
    const r = await run(adapter, slow, { network: "fabric_desk", onEvent: (x: any) => { stop = () => void adapter.cancel(x.execution_id); } });
    expect([r.result!.status, r.errors.at(-1)!.code]).toEqual(["CANCELLED", "CANCELLED"]);
  });
  it("the caller's signal cancels before, during and after the execution, always with a record", async () => {
    const before = await direct(() => ({ content: "x" }), { signal: AbortSignal.abort() });
    expect([(await before.done).log.events.at(-1)!.data.status, before.seen.models]).toEqual(["CANCELLED", 0]);

    const stop = new AbortController();
    const during = await direct(() => { stop.abort(); return never(); }, { signal: stop.signal }).done; // the scripted provider ignores the signal
    expect([during.result!.status, during.errors.at(-1)!.code]).toEqual(["OUTCOME_UNKNOWN", "CANCELLED"]);

    const late = new AbortController();
    const quick: Validator = { id: "quick", version: "1", run: () => ({ pass: true, reason: "ok" }) };
    const hung: Validator = { id: "hung", version: "1", run: () => { late.abort(); return never(); } };
    const after = await direct(() => ({ content: "x" }), { signal: late.signal, validators: [quick, hung] }).done;
    expect(after.verification!.validations.map((v) => v.result)).toEqual(["PASS", "CANNOT CHECK"]);
    expect([after.result!.status, (await verifyReceipt(after.receipt)).valid]).toEqual(["COMPLETED", true]);
  });
  it("runs at the same time do not mix: cancelling one leaves the others", async () => {
    const all = await Promise.all(Array.from({ length: 6 }, (_, i) => {
      const d = direct(async () => { await wait(20); return { content: `answer ${i}` }; }, { onEvent: (x: any) => { if (i === 2 && x.envelope) setTimeout(() => d.seen.adapter.cancel(x.execution_id), 5); } });
      return d.done;
    }));
    expect(all.map((r) => r.result!.payload?.text ?? r.result!.status)).toEqual(["answer 0", "answer 1", "CANCELLED", "answer 3", "answer 4", "answer 5"]);
    for (const r of all) expect((await verifyReceipt(r.receipt)).valid).toBe(true);
  });
});

describe("the official runtime, which cannot cancel", () => {
  it("asks for no consent and sends nothing once Fabric stopped waiting", async () => {
    const answers: string[] = [];
    const onConsent = vi.fn(async () => "allow" as const);
    const engine: any = { loadTop: async () => {}, trace: { events: [] }, runTurn: async () => { await wait(40); answers.push(await engine.onConsent({ peerOrigin: "https://p.test" })); return { text: "" }; } };
    const r = await official(engine, { hooks: { onConsent, credentials: { key: "sk-limits-test" } }, timeoutMs: 5 });
    await wait(80);
    expect([r.result!.status, answers, onConsent.mock.calls.length]).toEqual(["OUTCOME_UNKNOWN", ["decline"], 0]);
    expect((await verifyReceipt(r.receipt)).problems).toEqual([]);
  });
  it("a consent answered after the end is a decline", async () => {
    let answer = "";
    const engine: any = { loadTop: async () => {}, trace: { events: [] }, runTurn: async () => { answer = await engine.onConsent({ peerOrigin: "https://p.test" }); return { text: "" }; } };
    const r = await official(engine, { hooks: { onConsent: async () => { await wait(40); return "allow"; }, credentials: { key: "sk-limits-test" } }, timeoutMs: 5 });
    await wait(80);
    expect([answer, r.log.events.some((e) => e.type === "consent")]).toEqual(["decline", false]);
  });
  it("records a call that began and did not end as unknown", async () => {
    const trace = { events: [{ phase: "start", id: "s1", kind: "model_call" }, { phase: "end", id: "s1", kind: "model_call", status: "ok" }, { phase: "start", id: "s2", kind: "remote_call", peerOrigin: "p.test", network: "n" }] };
    const r = await official({ loadTop: async () => {}, trace, runTurn: never }, { timeoutMs: 5 });
    expect(r.result!.provenance.operations.map((o) => [o.kind, o.outcome])).toEqual([["model_call", "confirmed"], ["remote_agent", "unknown"]]);
  });
  it("cancelling by signal is an unknown outcome, never CANCELLED", async () => {
    const stop = new AbortController();
    const r = await official({ loadTop: async () => {}, trace: { events: [] }, runTurn: () => { stop.abort(); return never(); } }, { signal: stop.signal });
    expect([r.result!.status, r.errors.at(-1)!.code]).toEqual(["OUTCOME_UNKNOWN", "CANCELLED"]);
  });
  it("an engine that cannot start, or starts too late, runs nothing", async () => {
    const make = (createEngine: any, timeoutMs?: number) => { const a = browserRuntime({ version: "t", origin: SITE, fetch: siteFetch(), createEngine }); return { a, done: run(a, siteFetch(), { timeoutMs }) }; };
    const broken = make(async () => { throw new Error("no engine"); });
    const r = await broken.done;
    expect([r.result!.status, broken.a.getExecutionStatus(r.execution_id)]).toEqual(["FAILED", "FAILED"]);
    const runTurn = vi.fn();
    const late = await make(async () => { await wait(30); return { loadTop: async () => {}, runTurn }; }, 5).done;
    await wait(60);
    expect([late.result!.status, runTurn.mock.calls.length]).toEqual(["OUTCOME_UNKNOWN", 0]);
  });
});

it("times each stage, and keeps the times out of the receipt", async () => {
  const r = await direct(() => ({ content: "x" })).done;
  expect(Object.keys(r.timings!)).toEqual(["inspection", "compatibility", "envelope", "preparation", "execution", "verification", "receipt"]);
  expect(JSON.stringify(r.receipt)).not.toContain("timings");
});
