// Two engines, one network, one model: the 5 exams on fabric_desk, run by the official runtime
// (unmodified, in Node through the bench's browser shim) and by fabric-direct, Fabric's own
// engine. The same fixed code grades both. Usage:
//   node bench/src/engines.ts --model gemini:gemini-3.5-flash-lite [--repeats 3] [--delay-ms 4000]
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { EXAMS, withNetwork, type Exam } from "@fabric/core";
import { directRuntime, examValidator, referentialIntegrity, RuntimeRegistry, runLifecycle } from "@fabric/exec";
import { installBrowserShim, ORIGIN, runExam, scrub } from "./harness.ts";

const ROOT = new URL("../../", import.meta.url);
if (existsSync(new URL(".env", ROOT))) process.loadEnvFile(new URL(".env", ROOT));
const { values: a } = parseArgs({ options: { model: { type: "string", default: "gemini" }, repeats: { type: "string", default: "3" }, "delay-ms": { type: "string", default: "4000" } } });
const [provider, modelOverride] = a.model!.split(/:(.*)/s);
const P = provider.toUpperCase();
const setup = { id: a.model!, key: process.env[`${P}_API_KEY`] ?? "", baseUrl: (process.env[`${P}_BASE_URL`] ?? "").replace(/\/$/, ""), model: modelOverride || process.env[`${P}_MODEL`] || "" };
if (!setup.key || !setup.baseUrl || !setup.model) throw new Error(`Set ${P}_API_KEY, ${P}_BASE_URL and a model in .env`);

installBrowserShim();
const SITE_DIR = fileURLToPath(new URL("apps/web/public/", ROOT));
const desk = JSON.parse(await readFile(path.join(SITE_DIR, "fabric_desk.network.json"), "utf8"));
// The official engine runs the site's first network; fabric_desk is served in its place.
const officialUrl = `${ORIGIN}/fabric_bench.network.json`;
// fabric-direct reads the site's files as published, actions module included, from its own origin.
const DIRECT_SITE = "http://127.0.0.1:8798/";
const siteFiles = (async (input: any) => {
  const url = new URL(String(input?.url ?? input));
  const file = path.join(SITE_DIR, path.normalize(decodeURIComponent(url.pathname)));
  if (url.origin !== new URL(DIRECT_SITE).origin || !file.startsWith(SITE_DIR)) return new Response("not found", { status: 404 });
  try { return new Response(await readFile(file), { status: 200 }); } catch { return new Response("not found", { status: 404 }); }
}) as typeof fetch;
const registry = new RuntimeRegistry();
registry.register(directRuntime({ origin: DIRECT_SITE, fetch: siteFiles }));

type Row = { engine: string; exam: string; repeat: number; verdict: string; reason: string };
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function official(exam: Exam, r: number): Promise<Row> {
  const rec = await withNetwork(officialUrl, desk, () => runExam(setup, exam, r, {}));
  return { engine: "oaw official", exam: exam.id, repeat: r, verdict: rec.verdict, reason: rec.reason };
}
async function direct(exam: Exam, r: number, receipts: string): Promise<Row> {
  const run = await runLifecycle({
    manifestUrl: DIRECT_SITE + "agent-manifest.json", network: "fabric_desk", input: exam.prompt, registry, runtimeId: "fabric-direct", initiatingOrigin: DIRECT_SITE,
    hooks: { credentials: { key: setup.key, router: setup.baseUrl, model: setup.model } }, fetch: siteFiles, validators: [examValidator(exam), referentialIntegrity], timeoutMs: 120000,
  });
  await writeFile(path.join(receipts, `${exam.id}-${r}.receipt.json`), JSON.stringify(run.receipt, null, 2) + "\n");
  const graded = run.verification?.validations.find((v) => v.validator_id.startsWith("fabric.exam."));
  const failed = run.errors.map((e) => `${e.code}: ${e.description}`).join("; ");
  // A run with no answer (provider busy, quota) is CANNOT CHECK, as in the official harness.
  return { engine: "fabric-direct", exam: exam.id, repeat: r, verdict: run.result?.payload ? graded?.result ?? "CANNOT CHECK" : "CANNOT CHECK", reason: scrub(graded?.reason ?? failed ?? "no answer", [setup.key]) };
}
// A run with no answer is tried again after a minute, twice; one still without is counted and flagged.
async function withRetry(run: () => Promise<Row>): Promise<Row> {
  let row = await run();
  for (let t = 0; row.verdict === "CANNOT CHECK" && t < 2; t++) { await wait(60000); row = await run(); }
  return row;
}

const out = fileURLToPath(new URL(`bench/results/engines-${new Date().toISOString().replace(/[:.]/g, "-")}/`, ROOT));
const receipts = path.join(out, "receipts");
await mkdir(receipts, { recursive: true });
const repeats = Number(a.repeats);
const delay = Number(a["delay-ms"]);
console.log(`2 engines x ${EXAMS.length} exams x ${repeats} repeats = ${2 * EXAMS.length * repeats} runs on ${setup.model}, network fabric_desk`);
const rows: Row[] = [];
for (let r = 1; r <= repeats; r++) {
  for (const exam of EXAMS) {
    for (const go of [() => official(exam, r), () => direct(exam, r, receipts)]) {
      const row = await withRetry(go);
      rows.push(row);
      console.log(`| ${row.engine} | ${row.exam} #${row.repeat} | ${row.verdict} | ${row.reason} |`);
      if (delay) await wait(delay);
    }
  }
}

const engines = ["oaw official", "fabric-direct"];
const count = (e: string, v: string) => rows.filter((x) => x.engine === e && x.verdict === v).length;
const pairs = rows.filter((x) => x.engine === "oaw official").map((o) => [o, rows.find((d) => d.engine === "fabric-direct" && d.exam === o.exam && d.repeat === o.repeat)!]);
const comparable = pairs.filter(([o, d]) => o.verdict !== "CANNOT CHECK" && d.verdict !== "CANNOT CHECK");
const agree = comparable.filter(([o, d]) => o.verdict === d.verdict).length;
const md = [
  `# Two engines on ${setup.model}`, "", `Network fabric_desk, ${EXAMS.length} exams, ${repeats} repeats per engine. The same fixed code grades both engines' answers.`, "",
  "| Engine | Pass | Fail | Cannot check |", "| --- | --- | --- | --- |",
  ...engines.map((e) => `| ${e} | ${count(e, "PASS")}/${EXAMS.length * repeats} | ${count(e, "FAIL")} | ${count(e, "CANNOT CHECK")} |`), "",
  `Same verdict on ${agree} of ${comparable.length} exam runs both engines answered.`, "",
  "| Exam | oaw official | fabric-direct |", "| --- | --- | --- |",
  ...EXAMS.map((x) => `| ${x.id} | ${engines.map((e) => rows.filter((y) => y.engine === e && y.exam === x.id).map((y) => y.verdict).join(", ")).join(" | ")} |`), "",
  "## Runs", "", "| Engine | Exam | Verdict | Reason |", "| --- | --- | --- | --- |", ...rows.map((x) => `| ${x.engine} | ${x.exam} #${x.repeat} | ${x.verdict} | ${x.reason.replace(/\|/g, "/").slice(0, 200)} |`),
].join("\n");
await writeFile(path.join(out, "engines.md"), md + "\n");
await writeFile(path.join(out, "engines.json"), JSON.stringify({ model: setup.model, network: "fabric_desk", repeats, rows }, null, 2) + "\n");
console.log("\n" + md.split("## Runs")[0] + `\nWritten to ${out}`);
