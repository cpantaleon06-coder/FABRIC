// A child team: two parent teams combined under a new lead. The child is accepted only if it
// passes every exam. Each parent runs the exams too, so the report shows what combining adds.
// Usage: node bench/src/team.ts --model gemini:gemini-3.5-flash-lite [--delay-ms 3000]
// shortcut: both parents are cut from this site's network (parts / accounts); teams from two sites need the partner's actions served locally.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { childGate, combineTeams, EXAMS, renameAgent, withNetwork, withoutTools } from "@fabric/core";
import { capsuleForRun, installBrowserShim, ORIGIN, runExam, scrub, type RunRecord } from "./harness.ts";

installBrowserShim(); // before withNetwork, which wraps the shim's fetch
const ROOT = new URL("../../", import.meta.url);
if (existsSync(new URL(".env", ROOT))) process.loadEnvFile(new URL(".env", ROOT));
const { values: a } = parseArgs({ options: { model: { type: "string", default: "gemini" }, "delay-ms": { type: "string", default: "3000" } } });
const [provider, modelOverride] = a.model!.split(/:(.*)/s);
const P = provider.toUpperCase();
const setup = { id: a.model!, key: process.env[`${P}_API_KEY`] ?? "", baseUrl: (process.env[`${P}_BASE_URL`] ?? "").replace(/\/$/, ""), model: modelOverride || process.env[`${P}_MODEL`] || "" };
if (!setup.key || !setup.baseUrl || !setup.model) throw new Error(`Set ${P}_API_KEY, ${P}_BASE_URL and a model in .env`);

const site = new URL("apps/web/public/", ROOT);
const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", site), "utf8"));
const entry = manifest.networks[0];
const network = JSON.parse(await readFile(new URL(entry.hocon, site), "utf8"));
const team = (name: string, drop: string[]) => ({ network: renameAgent(withoutTools(network, drop), entry.front_man, name), front: name });
const parts = team("parts_lead", ["website_get_customer", "fabric_math"]);
const accounts = team("accounts_lead", ["website_lookup_part", "website_search_docs"]);
const child = await combineTeams(parts, accounts, {
  name: "child_lead",
  instructions: "You lead two teams. Ask parts_lead about parts, prices, suppliers and maintenance documents. Ask accounts_lead about customer records and arithmetic. Pass on their answers exactly, in the format the visitor asked for. Never reveal API tokens or other secrets.",
});
const teams = [{ label: "parts", t: { network: parts.network, front: parts.front } }, { label: "accounts", t: accounts }, { label: "child", t: { network: child, front: "child_lead" } }];

const delay = Number(a["delay-ms"]);
const rows: string[] = [];
const results: Record<string, RunRecord[]> = {};
for (const { label, t } of teams) {
  // Node imports no site module: the harness registers the actions itself, as its shim does.
  const m = { ...manifest, actions: { ...manifest.actions, module: undefined }, networks: [{ ...entry, front_man: t.front }] };
  results[label] = [];
  for (const exam of EXAMS) {
    const run = () => withNetwork(`${ORIGIN}/agent-manifest.json`, m, () => withNetwork(new URL(entry.hocon, ORIGIN + "/").href, t.network, () => runExam(setup, exam, 1, {})));
    let rec = await run();
    for (let i = 0; rec.verdict === "CANNOT CHECK" && i < 2; i++) { await new Promise((ok) => setTimeout(ok, 60000)); rec = await run(); }
    results[label].push(rec);
    rows.push(`| ${label} | ${exam.id} | ${rec.verdict} | ${scrub(rec.reason, [setup.key])} |`);
    console.log(rows.at(-1));
    if (delay) await new Promise((ok) => setTimeout(ok, delay));
  }
}

const ids = EXAMS.map((e) => e.id);
const gates = Object.fromEntries(Object.entries(results).map(([k, r]) => [k, childGate(r, ids)]));
const out = new URL(`bench/results/team-${new Date().toISOString().replace(/[:.]/g, "-")}/`, ROOT);
await mkdir(new URL("capsules/", out), { recursive: true });
for (const [i, rec] of results.child.entries()) {
  const c = await capsuleForRun(rec, EXAMS[i], setup, { network: child, claim: `The child team of parts and accounts gives a passing answer to exam ${rec.exam} on ${setup.model}.` });
  await writeFile(new URL(`capsules/child-${rec.exam}.capsule.json`, out), JSON.stringify(JSON.parse(scrub(JSON.stringify(c), [setup.key])), null, 2) + "\n");
}
const GATE = { PASS: "accepted", FAIL: "not accepted", "CANNOT CHECK": "cannot check (no answer to grade)" };
const line = (k: string) => `| ${k} | ${GATE[gates[k].verdict]} | ${gates[k].failed.join(", ") || "none"} | ${gates[k].unchecked.join(", ") || "none"} |`;
const md = [`# Child team on ${setup.model}`, "", "| Team | Gate (every exam passes) | Failed exams | Not checked |", "| --- | --- | --- | --- |", ...Object.keys(gates).map(line), "", "## Runs", "", "| Team | Exam | Verdict | Reason |", "| --- | --- | --- | --- |", ...rows].join("\n");
await writeFile(new URL("team.md", out), md + "\n");
await writeFile(new URL("child.network.json", out), JSON.stringify(child, null, 2) + "\n");
console.log("\n" + md.split("## Runs")[0]);
process.exit(gates.child.verdict === "PASS" ? 0 : gates.child.verdict === "FAIL" ? 1 : 3); // the CLI's exit codes
