// Checks that @fabric/core and @fabric/exec work outside this repo: packs both (which builds
// them), installs the two tarballs in an empty project with npm, then uses them there from
// plain Node and type-checks a TypeScript caller against the published types.
//
//   node scripts/build/pack-check.mjs
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, readFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stageSdk } from "./stage-sdk.mjs";
import { checkSdkContents } from "./check-sdk-contents.mjs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
execFileSync(process.execPath, ["--test", join(root, "scripts/build/check-sdk-contents.test.mjs")], { stdio: "inherit" });
const tmp = mkdtempSync(join(tmpdir(), "fabric-pack-"));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
try {
  const pkgs = join(tmp, "pkgs");
  for (const p of ["core", "exec"]) run("pnpm", ["pack", "--pack-destination", pkgs], join(root, "packages", p));
  const archives = readdirSync(pkgs).filter(f => f.endsWith(".tgz")).sort();
  assert.equal(archives.length, 2);
  const app = join(tmp, "app");
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "outside", private: true, type: "module" }));
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...archives.map((f) => join(pkgs, f))], app);

  const read = file => readFileSync(file, "utf8");
  const version = JSON.parse(read(join(root, "packages/core/package.json"))).version;
  for (const pkg of ["core", "exec"]) {
    const dir = join(app, "node_modules/@fabric", pkg);
    const meta = checkSdkContents(dir, pkg);
    assert.equal(meta.version, version);
    assert.ok(archives.includes(`fabric-${pkg}-${version}.tgz`));
    if (pkg === "exec") assert.equal(meta.dependencies["@fabric/core"], version);
    assert.equal(meta.exports["."].types, "./dist/index.d.ts");
    assert.equal(meta.exports["."].default, "./dist/index.js");
    assert.equal(read(join(dir, "dist/LICENSE")), read(join(root, "LICENSE")));
    const docs = read(join(dir, "README.md"));
    assert.ok(docs.includes(`fabric-${pkg}-${version}.tgz`));
    const notice = pkg === "core" ? "vendor/SOURCE.md" : "runtime/SOURCE.md";
    assert.ok(read(join(dir, "dist", notice)).length);
  }
  const examples = ["quickstart.mjs", "verify-receipt.mjs", "check-capsule.ts"];
  for (const name of examples) {
    copyFileSync(join(root, "examples/sdk", name), join(app, name));
  }
  process.stdout.write(run("node", ["quickstart.mjs"], app));
  writeFileSync(join(app, "invalid.json"), "{}");
  const rejected = spawnSync(process.execPath, ["verify-receipt.mjs", "invalid.json"], { cwd: app, encoding: "utf8" });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(JSON.parse(rejected.stdout).valid, false);
  const guide = read(join(root, "docs/use/sdk.md"));
  for (const f of [...archives, ...examples]) assert.ok(guide.includes(f), "Missing from SDK guide: " + f);
  run("node", ["--input-type=module", "-e", 'import schema from "@fabric/core/capsule.schema.json" with { type: "json" }; if (!schema.properties.digest) process.exit(1)'], app);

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
  writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, lib: ["ES2022", "DOM"] }, files: ["use.ts", "check-capsule.ts"] }));
  run(join(root, "apps/web/node_modules/.bin/tsc"), ["-p", "."], app);
  console.log("typed outside the repo: a TypeScript caller type-checks against the published declarations");
  // Copy the exact bytes tested above. Never publish from this script.
  if (process.argv.includes("--save")) {
    const target = stageSdk(root, version, out => {
      const files = [...archives, ...examples, "README.md"];
      for (const f of files) {
        const source = f === "README.md" ? join(root, "docs/use/sdk.md") : join(f.endsWith(".tgz") ? pkgs : app, f);
        copyFileSync(source, join(out, f));
      }
      const sums = files.map(f => createHash("sha256").update(readFileSync(join(out, f))).digest("hex") + "  " + f);
      writeFileSync(join(out, "SHA256SUMS"), sums.join("\n") + "\n");
    });
    console.log("Verified SDK:", target);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
