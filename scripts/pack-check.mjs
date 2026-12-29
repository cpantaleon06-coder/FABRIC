// Checks that @fabric/core and @fabric/exec work outside this repo: packs both (which builds
// them), installs the two tarballs in an empty project with npm, then uses them there from
// plain Node and type-checks a TypeScript caller against the published types.
//
//   node scripts/pack-check.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "fabric-pack-"));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
try {
  const pkgs = join(tmp, "pkgs");
  for (const p of ["core", "exec"]) run("pnpm", ["pack", "--pack-destination", pkgs], join(root, "packages", p));
  const app = join(tmp, "app");
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "outside", private: true, type: "module" }));
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...readdirSync(pkgs).map((f) => join(pkgs, f))], app);

  // The site's own files, served at https://site.test/ without a server.
  writeFileSync(join(app, "use.mjs"), `
import { readFileSync } from "node:fs";
import { browserRuntime, directRuntime, evaluateCompatibility, inspectArtifact, peersOf, requirementsOf } from "@fabric/exec";
import { EXAMS, capsuleFromExamRun, verifyCapsule } from "@fabric/core";
const PUBLIC = ${JSON.stringify(join(root, "apps/web/public/"))};
const SITE = "https://site.test/";
const site = async (input) => {
  const u = new URL(String(input?.url ?? input));
  if (u.origin !== new URL(SITE).origin) return new Response("not found", { status: 404 });
  try { return new Response(readFileSync(PUBLIC + u.pathname.slice(1))); } catch { return new Response("not found", { status: 404 }); }
};
const fail = (why) => { console.error("FAIL: " + why); process.exit(1); };
const i = await inspectArtifact(SITE + "agent-manifest.json", site);
if (i.networks.length < 2 || !i.networks.every((n) => n.validation.ok)) fail("the networks were not inspected with the bundled runtime validator");
const at = (rt, name) => evaluateCompatibility(requirementsOf(i, name), rt.inspect(), i.artifact_hash, peersOf(i));
const direct = directRuntime({ origin: SITE });
if (!at(direct, "fabric_desk").feasible || at(direct, "fabric_bench").feasible) fail("fabric-direct compatibility");
if (at(browserRuntime({ version: "x", origin: "https://other.test/", createEngine: async () => ({}) }), "fabric_desk").feasible) fail("another origin's network was called feasible");
const exam = EXAMS.find((e) => e.id === "E2-lookup");
const network = JSON.parse(readFileSync(PUBLIC + "fabric_bench.network.json", "utf8"));
const runRecord = { exam: exam.id, started_at: "2026-12-25T10:00:00.000Z", duration_ms: 1, verdict: "PASS", reason: "", answer: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}', error: null, model_calls: 1, resp_models: ["m"], prompt_tokens: null, completion_tokens: null, tool_calls: [], trace_errors: [] };
const capsule = await capsuleFromExamRun(exam, runRecord, { network, networkUrl: SITE + "fabric_bench", model: "m", author: { agent: "outside" } });
const v = await verifyCapsule(capsule);
if (!v.ok || !v.intact) fail("a capsule made outside the repo does not verify");
console.log("used outside the repo: " + i.networks.length + " networks inspected, compatibility, a sealed capsule");
`);
  process.stdout.write(run("node", ["use.mjs"], app));

  // A TypeScript caller, checked against the types in the tarballs only.
  writeFileSync(join(app, "use.ts"), `
import { evaluateCompatibility, inspectArtifact, requirementsOf, type CompatibilityResult } from "@fabric/exec";
import { EXAMS, type Capsule } from "@fabric/core";
export async function check(url: string): Promise<CompatibilityResult[]> {
  const i = await inspectArtifact(url);
  return i.networks.map((n) => evaluateCompatibility(requirementsOf(i, n.name), { id: "x", version: "1", capabilities: [{ capability: "network.execute" }] }));
}
export const first: string = EXAMS[0].id;
export type Kept = Capsule["digest"];
`);
  writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, lib: ["ES2022", "DOM"] }, files: ["use.ts"] }));
  run(join(root, "apps/web/node_modules/.bin/tsc"), ["-p", "."], app);
  console.log("typed outside the repo: a TypeScript caller type-checks against the published declarations");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
