// Exercise the installed executable against Fabric's own package checks.
// CI never executes a command supplied in an imported capsule.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const tmp = mkdtempSync(join(tmpdir(), "fabric-consumer-"));
const version = JSON.parse(readFileSync("packages/core/package.json", "utf8")).version;
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
mkdirSync("dist/evidence", { recursive: true });
const dir = mkdtempSync("dist/evidence/run-");
const out = join(dir, "packaging.capsule.json");
try {
  writeFileSync(join(tmp, "package.json"), '{"private":true}');
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund",
    resolve("dist/cli/fabric-cli-" + version + ".tgz")], { cwd: tmp, stdio: "inherit" });
  const bin = join(tmp, "node_modules/.bin/fabric");
  const invoke = (...args) => execFileSync(bin, args, { encoding: "utf8" }).trim();
  assert.equal(invoke("--version"), version);
  const result = spawnSync(bin, ["run", "--claim", "Fabric SDK packaging regression tests",
    "--revision", revision, "--agent", process.env.GITHUB_ACTIONS === "true" ? "github-actions" : "local-ci",
    "--no-log", "--out", out, "--", "node", "--test", "scripts/build/check-sdk-contents.test.mjs"], { stdio: "inherit" });
  if (result.error) throw result.error;
  const inspected = JSON.parse(invoke("inspect", out, "--json"));
  assert.equal(inspected.intact, true);
  assert.equal(inspected.revision, revision);
  assert.equal(inspected.check.command, "node --test scripts/build/check-sdk-contents.test.mjs");
  assert.equal(JSON.parse(readFileSync(out, "utf8")).output.text, undefined);
  console.log(out, inspected.recorded.verdict, inspected.digest);
  assert.equal(result.status, 0);
  assert.equal(inspected.recorded.verdict, "PASS");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
