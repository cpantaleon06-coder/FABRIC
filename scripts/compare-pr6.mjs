// Reproduce the reviewed Claude Code check on the revision checked out by CI.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const parent = "examples/pr-6/claude.json";
const codex = "examples/pr-6/codex.json";
const dir = "dist/pr-6";
const child = dir + "/rerun.json";
const parentDigest = "sha256:f878767b59a244d9297868a7761760349585f4d38af75fd5653acd74adb679cf";
const codexDigest = "sha256:001dd09c50e7d2af69fe6a6a5908de1472c86b8434495b6f6c5740e520c9d9bc";
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const agent = process.env.GITHUB_ACTIONS === "true" ? "github-actions" : "local-ci";
const cli = "packages/core/src/cli.ts";
const read = path => JSON.parse(readFileSync(path, "utf8"));
function json(...args) {
  return JSON.parse(execFileSync(process.execPath, [cli, ...args, "--json"], { encoding: "utf8" }));
}
function counts(path) {
  // Each workspace suite prints its own Vitest summary.
  const log = read(path).output.text.replaceAll(/\x1b\[[0-9;]*m/g, "");
  return Array.from(log.matchAll(/\bTests\s+(\d+) passed \((\d+)\)/g), m => [Number(m[1]), Number(m[2])]);
}
function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n");
}

mkdirSync(dir, { recursive: true });
try {
  const source = json("inspect", parent);
  assert.equal(source.digest, parentDigest);
  assert.equal(source.intact, true);
  assert.deepEqual(source.check, { kind: "command", command: "pnpm test", expect_exit_code: 0 });
  const baseline = json("compare", parent, codex);
  assert.equal(baseline.child.digest, codexDigest);
  assert.equal(baseline.child.revision, source.revision);
  const result = spawnSync(process.execPath, [cli, "rerun", parent, "--yes", "--digest", parentDigest,
    "--agent", agent, "--revision", revision, "--out", child], { stdio: "inherit" });
  if (result.error) throw result.error;
  const observed = json("inspect", child);
  assert.equal(observed.intact, true);
  assert.equal(observed.revision, revision);
  summary("| Agent | Verdict | Passed / total per suite | Revision |");
  summary("| --- | --- | --- | --- |");
  for (const [path, record] of [[parent, baseline.parent], [codex, baseline.child], [child, { ...observed, verdict: observed.recorded.verdict }]]) {
    summary(`| ${record.agent} | ${record.verdict} | ${counts(path).map(pair => pair.join("/")).join(", ") || "See log"} | \`${record.revision.slice(0, 12)}\` |`);
  }
  assert.equal(result.status, 0);
  const replay = json("compare", parent, child);
  const expected = counts(parent);
  assert.ok(expected.length && expected.every(([passed, total]) => passed === total && total > 0));
  assert.deepEqual(counts(codex), expected);
  assert.deepEqual(counts(child), expected);
  writeFileSync(dir + "/comparison.json", JSON.stringify({ baseline, replay, counts: expected }, null, 2));
  summary("**Match.** All three verdicts and suite counts agree.");
} catch (error) {
  summary("**Comparison failed.** See the step log and available evidence.");
  throw error;
}
