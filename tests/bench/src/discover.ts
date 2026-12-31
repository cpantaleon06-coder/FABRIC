// pnpm discover: read the challenge's public site list and probe every site's public files
// (manifest, networks, passport) with Fabric's discovery code. Writes tests/bench/results/discover-*/.
// Node applies no CORS, so "readable" here means published, not necessarily readable from a browser.
import { mkdir, writeFile } from "node:fs/promises";
import { parseSiteList, probeSites, SITE_LIST_URL } from "@fabric/exec";

const ROOT = new URL("../../../", import.meta.url);
const res = await fetch(SITE_LIST_URL);
if (!res.ok) throw new Error(`cannot read ${SITE_LIST_URL}: HTTP ${res.status}`);
const sites = parseSiteList(await res.text());
console.log(`${sites.length} sites listed at ${SITE_LIST_URL}`);
const timed: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15000) });
const probes = await probeSites(sites.map((s) => s.url), timed, { concurrency: 6, onProbe: (p) => console.log(`${p.manifest.status.padEnd(10)} ${p.site}`) });

const count = (f: (i: number) => boolean) => probes.filter((_, i) => f(i)).length;
const row = (i: number) => {
  const p = probes[i];
  const nets = p.networks.map((n) => `${n.name}${n.valid ? "" : " (problems)"}`).join(", ") || "none";
  const exams = p.passport.exams.length ? `${p.passport.exams.filter((e) => e.grading === "same as Fabric").length}/${p.passport.exams.length}` : "none";
  return `| ${sites[i].name.replace(/\|/g, "/")} | ${p.manifest.status} | ${nets} | ${p.networks.flatMap((n) => n.partners).length} | ${p.passport.status} | ${exams} |`;
};
const md = [
  `# Discovery, ${new Date().toISOString()}`, "", `Source: ${SITE_LIST_URL}`, "",
  `- Sites listed: ${sites.length}`,
  `- Manifest read: ${count((i) => probes[i].manifest.status === "read")}`,
  `- At least one network that passes Fabric's inspection: ${count((i) => probes[i].networks.some((n) => n.valid))}`,
  `- Networks that call partner sites: ${count((i) => probes[i].networks.some((n) => n.partners.length > 0))}`,
  `- Passport (agent-facts.json) published: ${count((i) => probes[i].passport.status !== "none" && probes[i].passport.status !== "unreadable")}, valid AgentFacts: ${count((i) => probes[i].passport.status === "valid")}`,
  `- Exams Fabric's code can grade: ${count((i) => probes[i].passport.exams.some((e) => e.grading === "same as Fabric"))}`,
  "", "Node applies no CORS: a browser may still be refused some of these files.", "",
  "| Site | Manifest | Networks | Partner calls | Passport | Exams Fabric grades |", "| --- | --- | --- | --- | --- | --- |", ...probes.map((_, i) => row(i)),
].join("\n");
const out = new URL(`tests/bench/results/discover-${new Date().toISOString().replace(/[:.]/g, "-")}/`, ROOT);
await mkdir(out, { recursive: true });
await writeFile(new URL("discovery.md", out), md + "\n");
await writeFile(new URL("probes.json", out), JSON.stringify(probes, null, 2) + "\n");
console.log("\n" + md.split("\n| Site")[0] + `\nWrote ${out.pathname}`);
