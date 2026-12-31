// Measure the execution engine (@fabric/exec) against an earlier version of itself, on the same
// workloads and computer. No model is called and nothing leaves the process: the site, the model
// provider and the verifiers are scripted, with fixed delays, so what is measured is Fabric.
//   pnpm perf                      this working tree against HEAD
//   pnpm perf --against <commit>   against another commit
//   pnpm perf --only <text>        only the workloads whose name has this text
// Each workload runs in its own process, base and new side by side, twice, so a slow moment of the
// computer falls on both. Takes about a minute. Prints a table; writes .cache/perf/results.json.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const OUT = path.join(ROOT, ".cache/perf");
const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };

// ---- The scripted world ----
const SITE = "https://site.test/", ROUTER = "https://router.test/v1", KEY = "perf-fake-key";
const PUBLIC = path.join(ROOT, "apps/web/public");
const files = new Map(readdirSync(PUBLIC).filter((f) => statSync(path.join(PUBLIC, f)).isFile()).map((f) => [f, readFileSync(path.join(PUBLIC, f), "utf8")]));
const count = { requests: 0, hashes: 0, hashed_bytes: 0 };
const wait = (ms: number, signal?: AbortSignal | null) => new Promise<void>((ok, no) => { const t = setTimeout(ok, ms); signal?.addEventListener("abort", () => { clearTimeout(t); no(signal.reason); }); });

type World = { delay?: number; answer?: string; action?: string; provider?: "busy" | "hung" };
function world(w: World = {}): typeof fetch {
  return (async (input: any, init?: any) => {
    const url = new URL(String(input?.url ?? input));
    count.requests++;
    if (url.href.startsWith(ROUTER)) {
      if (w.provider === "busy") return new Response("busy", { status: 429 });
      if (w.provider === "hung") return wait(60_000, init?.signal);
      const last = JSON.parse(init.body).messages.at(-1);
      const message = last.role === "user" ? { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "website_lookup_part", arguments: '{"sku":"QK-12"}' } }] } : { content: w.answer ?? "QK-12 costs 42.50 euros, supplied by Brannock & Vale." };
      return Response.json({ choices: [{ message }] });
    }
    if (w.delay) await wait(w.delay, init?.signal);
    if (url.pathname === "/huge") { // 64 MB, made as it is read
      let left = 64;
      return new Response(new ReadableStream({ pull(c) { if (left-- > 0) c.enqueue(new Uint8Array(1 << 20).fill(97)); else c.close(); } }));
    }
    const file = url.pathname.slice(1);
    if (file === "site-actions.js" && w.action) return new Response(w.action);
    return files.has(file) ? new Response(files.get(file)) : new Response("not found", { status: 404 });
  }) as typeof fetch;
}

// ---- Workloads: each gives one iteration, on the engine under test ----
type Workload = { n: number; about: string; setup: (x: any) => () => Promise<unknown>; per?: number };
const direct = (x: any, w: World = {}, extra: object = {}) => {
  const f = world(w);
  const registry = new x.RuntimeRegistry();
  registry.register(x.directRuntime({ origin: SITE, fetch: f, modelFetch: f }));
  return () => x.runLifecycle({ manifestUrl: SITE + "agent-manifest.json", network: "fabric_desk", input: "What does QK-12 cost?", registry, runtimeId: "fabric-direct", initiatingOrigin: SITE, fetch: f, hooks: { credentials: { key: KEY, router: ROUTER, model: "scripted" } }, validators: [x.referentialIntegrity], ...extra });
};
const official = (x: any, w: World = {}) => { // the official runtime's adapter, with a scripted engine
  const f = world(w);
  const registry = new x.RuntimeRegistry();
  registry.register(x.browserRuntime({ version: "perf", origin: SITE, fetch: f, createEngine: async () => ({ loadTop: async () => {}, runTurn: async () => ({ text: "QK-12 costs 42.50 euros." }), trace: { events: [] } }) }));
  return () => x.runLifecycle({ manifestUrl: SITE + "agent-manifest.json", input: "hi", registry, runtimeId: "oaw-browser", initiatingOrigin: SITE, fetch: f, hooks: { credentials: { key: KEY } }, validators: [x.referentialIntegrity] });
};
const validators = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v${i}`, version: "1", run: async () => { await wait(20); return { pass: true, reason: "ok" }; } }));
const oracles = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `o${i}`, version: "1", type: "code", methodology: "scripted", examine: async () => { await wait(20); return { verdict: "confirms", evidence: [] }; } }));

const WORKLOADS: Record<string, Workload> = {
  "small run": { n: 120, about: "one lookup on fabric-direct, no delays: Fabric's own time", setup: (x) => direct(x) },
  "small run, site 20 ms away": { n: 15, about: "the same, each site request takes 20 ms", setup: (x) => direct(x, { delay: 20 }) },
  "official runtime, site 20 ms away": { n: 10, about: "oaw-browser adapter: inspects, checks before and after the run", setup: (x) => official(x, { delay: 20 }) },
  "large answer, 2 MB": { n: 12, about: "the agent answers with 2 MB of text", setup: (x) => direct(x, { answer: "word ".repeat(400_000) }) },
  "8 validators, 20 ms each": { n: 10, about: "independent asynchronous validators", setup: (x) => direct(x, {}, { validators: validators(8) }) },
  "8 oracles, 20 ms each": { n: 10, about: "independent oracles", setup: (x) => direct(x, {}, { oracles: oracles(8) }) },
  "inspect, first time": { n: 150, about: "a manifest URL not seen before each time, no delays", setup: (x) => { const f = world(); let i = 0; return () => x.inspectArtifact(`${SITE}agent-manifest.json?first=${i++}`, f); } },
  "inspect again, unchanged": { n: 200, about: "the same artifact inspected again, no delays", setup: (x) => { const f = world(); return () => x.inspectArtifact(SITE + "agent-manifest.json", f); } },
  "inspect again, site 20 ms away": { n: 25, about: "the same, each request takes 20 ms", setup: (x) => { const f = world({ delay: 20 }); return () => x.inspectArtifact(SITE + "agent-manifest.json", f); } },
  "40 runs, 8 at a time": { n: 5, per: 40, about: "concurrent executions, site 20 ms away", setup: (x) => { const go = direct(x, { delay: 20 }); return async () => { let left = 40; await Promise.all(Array.from({ length: 8 }, async () => { while (left-- > 0) await go(); })); }; } },
  "failed run": { n: 100, about: "the provider answers HTTP 429", setup: (x) => direct(x, { provider: "busy" }) },
  "interrupted run": { n: 12, about: "the provider hangs; the run has 30 ms", setup: (x) => direct(x, { provider: "hung" }, { timeoutMs: 30 }) },
  "cited source of 64 MB": { n: 3, about: "the answer cites a URL that serves 64 MB", setup: (x) => direct(x, { answer: "See https://source.test/huge" }) },
  "log 1000 events": { n: 12, about: "append 1000 events to one log", setup: (x) => async () => { const log = new x.EventLog("e"); for (let i = 0; i < 1000; i++) await log.append("operation", "perf", { id: `op-${i}`, kind: "model_call", target: "https://router.test", effect: "read", outcome: "confirmed" }); return log; } },
  "check 1000 events": { n: 20, about: "verify the hash chain of 1000 events", setup: (x) => { const log = new x.EventLog("e"); for (let i = 0; i < 1000; i++) void log.append("operation", "perf", { id: `op-${i}`, kind: "model_call", target: "https://router.test", effect: "read", outcome: "confirmed" }); return async () => { await log.flush(); const p = await x.verifyChain(log.events, "e"); if (p.length) throw new Error(p[0]); }; } },
};

// ---- One stage at a time, with the network, hash and time cost of each ----
async function stages(x: any) {
  const f = world();
  const out: Record<string, { ms: number[]; requests: number; hashes: number; hashed_bytes: number }> = {};
  const timed = async (name: string, work: () => any) => {
    const before = { ...count }, t = performance.now();
    const r = await work();
    const s = (out[name] ??= { ms: [], requests: 0, hashes: 0, hashed_bytes: 0 });
    s.ms.push(performance.now() - t);
    for (const k of ["requests", "hashes", "hashed_bytes"] as const) s[k] = count[k] - before[k]; // the last round: after any warm-up
    return r;
  };
  const runtime = x.directRuntime({ origin: SITE, fetch: f, modelFetch: f });
  const info = runtime.inspect();
  for (let i = 0; i < 80; i++) {
    const inspection = await timed("artifact inspection", () => x.inspectArtifact(SITE + "agent-manifest.json", f));
    const reqs = x.requirementsOf(inspection, "fabric_desk");
    await timed("compatibility", () => x.evaluateCompatibility(reqs, info, inspection.artifact_hash, x.peersOf(inspection)));
    const envelope = await timed("envelope", () => { const e = x.createEnvelope({ inspection, network: "fabric_desk", runtime: { id: info.id, version: info.version }, capabilities: reqs, initiating_origin: SITE }); x.validateEnvelope(e, { secrets: [KEY] }); return e; });
    const prepared = await timed("runtime preparation", () => runtime.prepare(envelope, inspection));
    const log = new x.EventLog(envelope.execution_id);
    await timed("event logging (3 events)", async () => { await log.append("inspected", "fabric", { artifact_hash: inspection.artifact_hash }); await log.append("compatibility", "fabric", { outcome: "COMPATIBLE" }); await log.append("envelope", "fabric", envelope); });
    const raw = await timed("execution (2 model calls, 1 action)", () => runtime.execute(prepared, "What does QK-12 cost?", { credentials: { key: KEY, router: ROUTER, model: "scripted" }, log }));
    const net = inspection.networks.find((n: any) => n.name === "fabric_desk");
    const result = { schema: "fabric.result/1", execution_id: envelope.execution_id, result_id: "r", agent: { network: net.name, front_man: net.front_man, origin: inspection.origin }, artifact: { manifest_url: inspection.manifest_url, version: net.version, hash: net.hash }, runtime: envelope.runtime, executed_at: new Date().toISOString(), status: raw.status, output_schema: "fabric:text", payload: { text: raw.output }, payload_hash: await sha(raw.output), claims: [{ id: "answer", text: raw.output }], sources: [], evidence: log.events.filter((e: any) => ["operation", "output", "state"].includes(e.type)).map((e: any) => e.hash), errors: [], provenance: { model: null, operations: raw.operations } };
    const report = await timed("verification", () => x.verifyResult({ result, envelope, events: log.events, validators: [x.referentialIntegrity], fetch: f }));
    if (report.status === "VERIFICATION_FAILED") throw new Error("the stage profile no longer builds a valid result");
    await timed("receipt", () => x.buildReceipt({ envelope, input: "What does QK-12 cost?", result, events: log.events, report }));
  }
  return Object.fromEntries(Object.entries(out).map(([k, s]) => [k, { ...s, ms: s.ms.slice(20) }]));
}
const sha = async (t: string) => "sha256:" + Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))).toString("hex");

async function child(name: string, engine: string) {
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest = ((a: any, d: any) => { count.hashes++; count.hashed_bytes += d.byteLength; return digest(a, d); }) as typeof crypto.subtle.digest;
  const x = await import(pathToFileURL(path.join(engine, "packages/exec/src/index.ts")).href);
  if (name === "stages") return { stages: await stages(x) };
  const w = WORKLOADS[name];
  const go = w.setup(x);
  for (let i = 0; i < Math.min(10, Math.ceil(w.n / 5)); i++) await go(); // warm up
  (globalThis as any).gc();
  const start = { ...count }, cpu0 = process.cpuUsage(), rss0 = process.memoryUsage().rss;
  let peak = rss0;
  const watch = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 5);
  const ms: number[] = [];
  for (let i = 0; i < w.n; i++) { const t = performance.now(); await go(); ms.push(performance.now() - t); peak = Math.max(peak, process.memoryUsage().rss); }
  clearInterval(watch);
  const cpu = process.cpuUsage(cpu0), runs = w.n * (w.per ?? 1);
  const counted = { requests: (count.requests - start.requests) / runs, hashes: (count.hashes - start.hashes) / runs, hashed_kb: (count.hashed_bytes - start.hashed_bytes) / 1024 / runs };
  // What one finished run keeps in memory while the caller holds it.
  (globalThis as any).gc();
  const heap = process.memoryUsage().heapUsed;
  const held: unknown[] = [];
  for (let i = 0; i < 10; i++) held.push(await go());
  (globalThis as any).gc();
  if (held.length !== 10) throw new Error("unreachable"); // keeps the runs reachable until here
  const kept = (process.memoryUsage().heapUsed - heap) / 10;
  return { ms, runs, cpu_ms: (cpu.user + cpu.system) / 1000 / runs, peak_mb: peak / 2 ** 20, kept_kb: kept / 1024, ...counted };
}

// ---- The comparison ----
// The packages as they were at a commit, runnable: only their dependencies are linked, not copied.
function checkout(ref: string): string {
  const commit = execFileSync("git", ["rev-parse", "--short=12", `${ref}^{commit}`], { cwd: ROOT, encoding: "utf8" }).trim();
  const dir = path.join(OUT, commit);
  if (!existsSync(path.join(dir, "packages/exec/node_modules"))) {
    mkdirSync(dir, { recursive: true });
    execFileSync("tar", ["x", "-C", dir], { input: execFileSync("git", ["archive", commit, "packages", "vendor"], { cwd: ROOT, maxBuffer: 1 << 28 }) });
    symlinkSync(path.join(ROOT, "packages/core/node_modules"), path.join(dir, "packages/core/node_modules"));
    mkdirSync(path.join(dir, "packages/exec/node_modules/@fabric"), { recursive: true });
    symlinkSync(path.join(dir, "packages/core"), path.join(dir, "packages/exec/node_modules/@fabric/core"));
    symlinkSync(path.join(ROOT, "packages/exec/node_modules/ajv"), path.join(dir, "packages/exec/node_modules/ajv"));
  }
  return dir;
}
const at = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))];
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
// Memory kept is a difference between two heap sizes, so noise can make it negative: shown as 0.
const f1 = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

async function measure(name: string, engine: string) {
  const { stdout } = await promisify(execFile)(process.execPath, ["--expose-gc", "--disable-warning=ExperimentalWarning", fileURLToPath(import.meta.url), "--child", name, "--engine", engine], { cwd: ROOT, maxBuffer: 1 << 28, timeout: 120_000 });
  return JSON.parse(stdout.trim().split("\n").at(-1)!);
}
const pair = (name: string, base: string) => Promise.all([measure(name, base), measure(name, ROOT)]);
const merge = (a: any, b: any) => ({ ...a, ms: [...a.ms, ...b.ms], cpu_ms: (a.cpu_ms + b.cpu_ms) / 2, peak_mb: Math.max(a.peak_mb, b.peak_mb), kept_kb: (a.kept_kb + b.kept_kb) / 2 });

if (arg("--child")) {
  console.log(JSON.stringify(await child(arg("--child")!, arg("--engine")!)));
} else {
  const base = checkout(arg("--against") ?? "HEAD");
  const only = arg("--only") ?? "";
  const results: any = { against: path.basename(base), node: process.version, at: new Date().toISOString(), workloads: {}, stages: {} };
  console.log(`Base: ${path.basename(base)}. New: the working tree. Node ${process.version}.\n`);
  console.log("| Workload | Median ms | p95 ms | Runs/s | CPU ms/run | Peak MB | Kept KB/run | Requests | Hashes | Hashed KB |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const name of Object.keys(WORKLOADS).filter((n) => n.includes(only))) {
    const [[b1, n1], [b2, n2]] = [await pair(name, base), await pair(name, base)];
    const [b, n] = [merge(b1, b2), merge(n1, n2)];
    results.workloads[name] = { about: WORKLOADS[name].about, base: b, new: n };
    const two = (x: number, y: number) => `${f1(x)} → ${f1(y)}`;
    const perIter = WORKLOADS[name].per ?? 1;
    console.log(`| ${name} | ${two(at(b.ms, 0.5), at(n.ms, 0.5))} | ${two(at(b.ms, 0.95), at(n.ms, 0.95))} | ${two((1000 * perIter) / avg(b.ms), (1000 * perIter) / avg(n.ms))} | ${two(b.cpu_ms, n.cpu_ms)} | ${two(b.peak_mb, n.peak_mb)} | ${two(Math.max(0, b.kept_kb), Math.max(0, n.kept_kb))} | ${two(b.requests, n.requests)} | ${two(b.hashes, n.hashes)} | ${two(b.hashed_kb, n.hashed_kb)} |`);
  }
  if ("stages".includes(only)) {
    const [b, n] = (await pair("stages", base)).map((r) => r.stages);
    results.stages = { base: b, new: n };
    console.log("\n| Stage (no delays) | Median ms | p95 ms | Requests | Hashes | Hashed KB |\n| --- | --- | --- | --- | --- | --- |");
    for (const k of Object.keys(b)) console.log(`| ${k} | ${f1(at(b[k].ms, 0.5))} → ${f1(at(n[k].ms, 0.5))} | ${f1(at(b[k].ms, 0.95))} → ${f1(at(n[k].ms, 0.95))} | ${b[k].requests} → ${n[k].requests} | ${b[k].hashes} → ${n[k].hashes} | ${f1(b[k].hashed_bytes / 1024)} → ${f1(n[k].hashed_bytes / 1024)} |`);
  }
  writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results));
}
