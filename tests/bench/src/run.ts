// The slogan test: 1 network x 5 exams x 2 models x 3 repeats = 30 runs.
// Usage (from the repo root): node tests/bench/src/run.ts [--repeats 3] [--exams E1-math,E2-lookup] [--models deepseek,gemini:gemini-3.6-flash] [--delay-ms 3000] [--list-models]
// "--models site" runs on the model a hosted site pays for, with no key (FABRIC_SITE_DIR, docs/operate/deployment.md).
// Keys come from the repo's .env (see .env.example). They are never written to the results.
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { EXAMS } from "@fabric/core";
import { capsuleForRun, runExam, scrub, siteSetup, type ModelSetup, type Prices, type RunRecord } from "./harness.ts";

const ROOT = new URL("../../../", import.meta.url);
const envFile = new URL(".env", ROOT);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values: args } = parseArgs({
  options: {
    repeats: { type: "string", default: "3" },
    exams: { type: "string", default: EXAMS.map((e) => e.id).join(",") },
    models: { type: "string", default: "deepseek,gemini" },
    "delay-ms": { type: "string", default: "3000" },
    retries: { type: "string", default: "2" },
    "retry-wait-ms": { type: "string", default: "30000" },
    "list-models": { type: "boolean", default: false },
  },
});

const PROVIDERS: Record<string, { key: string; base: string; model: string }> = {
  deepseek: { key: "DEEPSEEK_API_KEY", base: "DEEPSEEK_BASE_URL", model: "DEEPSEEK_MODEL" },
  gemini: { key: "GEMINI_API_KEY", base: "GEMINI_BASE_URL", model: "GEMINI_MODEL" },
};

const setups: ModelSetup[] = [];
const problems: string[] = [];
// Each entry is a provider id, or provider:model to override that provider's model.
for (const entry of args.models!.split(",")) {
  const [id, modelOverride] = entry.split(/:(.*)/s);
  if (entry === "site") {
    setups.push(await siteSetup());
    continue;
  }
  const p = PROVIDERS[id];
  if (!p) {
    problems.push(`unknown model id ${id}`);
    continue;
  }
  const key = process.env[p.key] ?? "";
  const baseUrl = (process.env[p.base] ?? "").replace(/\/$/, "");
  const model = modelOverride || process.env[p.model] || "";
  if (!key) problems.push(`${p.key} is not set in .env`);
  if (!baseUrl) problems.push(`${p.base} is not set in .env`);
  if (!model && !args["list-models"]) problems.push(`${p.model} is not set in .env (run with --list-models to see the ids)`);
  setups.push({ id: modelOverride ? entry : id, baseUrl, model, key });
}
const secrets = setups.map((s) => s.key);
if (problems.length) {
  console.error("Cannot start:\n  " + problems.join("\n  "));
  process.exit(2);
}

if (args["list-models"]) {
  for (const s of setups) {
    const resp = await fetch(`${s.baseUrl}/models`, { headers: { Authorization: `Bearer ${s.key}` } });
    const text = scrub(await resp.text(), secrets);
    let ids: string[] = [];
    try {
      ids = (JSON.parse(text).data ?? []).map((m: any) => m.id);
    } catch {}
    console.log(`${s.id}: HTTP ${resp.status}\n  ${ids.length ? ids.join("\n  ") : text.slice(0, 300)}`);
  }
  process.exit(0);
}

const pricesFile = new URL("tests/bench/prices.json", ROOT);
const providerPrices: Prices = JSON.parse(await readFile(pricesFile, "utf8"));
// A listed price is for the provider's default model only; an overridden model gets no price.
const prices: Prices = Object.fromEntries(setups.map((s) => [s.id, providerPrices[s.id]]).filter(([, v]) => v));
const exams = args.exams!.split(",").map((id) => {
  const e = EXAMS.find((x) => x.id === id);
  if (!e) throw new Error(`unknown exam ${id}`);
  return e;
});
const repeats = Number(args.repeats);
const delay = Number(args["delay-ms"]);
const retries = Number(args.retries);
const retryWait = Number(args["retry-wait-ms"]);

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = new URL(`tests/bench/results/${stamp}/`, ROOT);
await mkdir(outDir, { recursive: true });
const runsFile = new URL("runs.jsonl", outDir);
const capsuleDir = new URL("capsules/", outDir);
await mkdir(capsuleDir, { recursive: true });
const total = repeats * exams.length * setups.length;
console.log(`Writing ${total} runs to ${outDir.pathname}`);

// Interleave models so both meet the same provider conditions over time.
const records: RunRecord[] = [];
let n = 0;
for (let r = 1; r <= repeats; r++) {
  for (const exam of exams) {
    for (const setup of setups) {
      n++;
      // A run with no answer (provider busy, timeout) is tried again. Every try is logged;
      // only the last one counts. All bench actions are reads, so a retry repeats no write.
      let rec: RunRecord;
      for (let attempt = 1; ; attempt++) {
        rec = { ...(await runExam(setup, exam, r, prices)), attempt } as RunRecord;
        await appendFile(runsFile, scrub(JSON.stringify(rec), secrets) + "\n");
        console.log(`[${n}/${total}] ${setup.id} ${exam.id} #${r} try ${attempt}: ${rec.verdict} (${rec.reason}) ${rec.duration_ms} ms, ${rec.model_calls} model calls`);
        if (rec.verdict !== "CANNOT CHECK" || attempt > retries) break;
        await new Promise((ok) => setTimeout(ok, retryWait));
      }
      records.push(rec);
      const capsule = await capsuleForRun(rec, exam, setup);
      await writeFile(new URL(`${capsule.id}.capsule.json`, capsuleDir), scrub(JSON.stringify(capsule, null, 2), secrets) + "\n");
      if (delay) await new Promise((ok) => setTimeout(ok, delay));
    }
  }
}

// Summary: passes per model, per exam, cost and errors.
const lines: string[] = ["# Slogan test result", "", `Runs: ${records.length}. Started ${records[0]?.started_at}.`, ""];
const byModel = setups.map((s) => {
  const rs = records.filter((x) => x.model_id === s.id);
  const count = (v: string) => rs.filter((x) => x.verdict === v).length;
  const costs = rs.map((x) => x.cost_usd);
  const cost = costs.every((c) => c != null) ? costs.reduce((a, c) => a + (c as number), 0) : null;
  return { s, rs, pass: count("PASS"), fail: count("FAIL"), cannot: count("CANNOT CHECK"), cost };
});
lines.push("| Model | PASS | FAIL | CANNOT CHECK | Cost (USD) |", "| --- | --- | --- | --- | --- |");
for (const m of byModel) {
  lines.push(`| ${m.s.id} (${m.s.model}) | ${m.pass}/${m.rs.length} | ${m.fail} | ${m.cannot} | ${m.cost == null ? "unknown" : m.cost.toFixed(4)} |`);
}
lines.push("", "| Exam | " + setups.map((s) => s.id).join(" | ") + " |", "| --- |" + setups.map(() => " --- |").join(""));
for (const exam of exams) {
  lines.push(`| ${exam.id} | ` + setups.map((s) => records.filter((x) => x.model_id === s.id && x.exam === exam.id).map((x) => x.verdict[0]).join(" ")).join(" | ") + " |");
}
if (byModel.length === 2) {
  const [a, b] = byModel;
  const gap = Math.abs(a.pass - b.pass);
  const cannot = a.cannot + b.cannot;
  lines.push("", `Gap: ${gap} passes. Rule: 3 or more keeps the slogan.`);
  if (cannot) lines.push(`Warning: ${cannot} runs are CANNOT CHECK, so the gap is not final.`);
  else lines.push(gap >= 3 ? "Decision: keep the slogan." : "Decision: lead with credit and repair.");
}
const errors = records.filter((x) => x.error || x.trace_errors.length);
if (errors.length) {
  lines.push("", "## Errors", "");
  for (const x of errors) lines.push(`- ${x.model_id} ${x.exam} #${x.repeat}: ${x.error ?? x.trace_errors.join("; ")}`);
}
await writeFile(new URL("summary.md", outDir), scrub(lines.join("\n") + "\n", secrets));
console.log("\n" + lines.join("\n"));
