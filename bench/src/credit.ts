// Credit per agent: Shapley values over the lead agent's tools, measured with real exam runs.
// Usage: node bench/src/credit.ts --model gemini:gemini-3.5-flash-lite [--players a,b] [--repeats 1] [--delay-ms 3000]
// v(S) = exams passed when the lead may call only the tools in S. 2^n coalitions x exams x repeats runs.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { EXAMS, shapley, withNetwork, withoutTools } from "@fabric/core";
import { installBrowserShim, ORIGIN, runExam, scrub } from "./harness.ts";

installBrowserShim(); // before withNetwork, which wraps the shim's fetch

const ROOT = new URL("../../", import.meta.url);
if (existsSync(new URL(".env", ROOT))) process.loadEnvFile(new URL(".env", ROOT));
const { values: a } = parseArgs({ options: { model: { type: "string", default: "gemini" }, players: { type: "string" }, repeats: { type: "string", default: "1" }, "delay-ms": { type: "string", default: "3000" } } });

const [provider, modelOverride] = a.model!.split(/:(.*)/s);
const P = provider.toUpperCase();
const setup = { id: a.model!, key: process.env[`${P}_API_KEY`] ?? "", baseUrl: (process.env[`${P}_BASE_URL`] ?? "").replace(/\/$/, ""), model: modelOverride || process.env[`${P}_MODEL`] || "" };
if (!setup.key || !setup.baseUrl || !setup.model) throw new Error(`Set ${P}_API_KEY, ${P}_BASE_URL and a model in .env`);

const site = new URL("apps/web/public/", ROOT);
const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", site), "utf8"));
const entry = manifest.networks[0];
const network = JSON.parse(await readFile(new URL(entry.hocon, site), "utf8"));
const lead = network.tools.find((t: any) => t.name === entry.front_man);
// Partners need a consent card, so they are not players by default.
const players = a.players ? a.players.split(",") : lead.tools.filter((t: string) => !t.startsWith("http"));
const hocon = new URL(entry.hocon, ORIGIN + "/").href;
const repeats = Number(a.repeats);
const delay = Number(a["delay-ms"]);
console.log(`${2 ** players.length} coalitions x ${EXAMS.length} exams x ${repeats} = ${2 ** players.length * EXAMS.length * repeats} runs on ${setup.model}`);

const rows: string[] = [];
let cannot = 0;
const values = await shapley(players, async (coalition) => {
  if (!coalition.length) return 0; // no tools: nothing grounded can pass, and no run is spent
  const net = withoutTools(network, players.filter((p) => !coalition.includes(p)));
  let passes = 0;
  for (let r = 1; r <= repeats; r++) {
    for (const exam of EXAMS) {
      // A run with no answer (provider busy) is tried again; one still without is counted and flagged.
      let rec = await withNetwork(hocon, net, () => runExam(setup, exam, r, {}));
      for (let t = 0; rec.verdict === "CANNOT CHECK" && t < 2; t++) {
        await new Promise((ok) => setTimeout(ok, 60000));
        rec = await withNetwork(hocon, net, () => runExam(setup, exam, r, {}));
      }
      if (rec.verdict === "CANNOT CHECK") cannot++;
      passes += rec.verdict === "PASS" ? 1 : 0;
      rows.push(`| ${coalition.join(", ")} | ${exam.id} #${r} | ${rec.verdict} | ${scrub(rec.reason, [setup.key])} |`);
      console.log(rows.at(-1));
      if (delay) await new Promise((ok) => setTimeout(ok, delay));
    }
  }
  return passes / repeats;
});

const out = new URL(`bench/results/credit-${new Date().toISOString().replace(/[:.]/g, "-")}/`, ROOT);
await mkdir(out, { recursive: true });
const md = [`# Credit per agent on ${setup.model}`, "", "Shapley value = average exams passed that each tool adds (empty coalition counted as 0, not run).", "",
  ...(cannot ? [`Warning: ${cannot} runs stayed CANNOT CHECK and count as not passed, so these values are not final.`, ""] : []),
  "| Player | Credit (exams) |", "| --- | --- |", ...Object.entries(values).map(([p, v]) => `| ${p} | ${v.toFixed(2)} |`),
  "", "## Runs", "", "| Coalition | Exam | Verdict | Reason |", "| --- | --- | --- | --- |", ...rows].join("\n");
await writeFile(new URL("credit.md", out), md + "\n");
await writeFile(new URL("credit.json", out), JSON.stringify({ model: setup.model, players, values, cannot_check: cannot }, null, 2) + "\n");
console.log("\n" + md.split("## Runs")[0]);
