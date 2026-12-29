import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const dir = mkdtempSync(path.join(os.tmpdir(), "capsule-cli-"));
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));

describe("capsule CLI", () => {
  const first = path.join(dir, "first.json");

  it("writes a PASS capsule for a command that exits 0, and FAIL otherwise", () => {
    expect(cli("command", "--claim", "prints ok", "--model", "m1", "--out", first, "--", process.execPath, "-e", 'console.log("ok \\"quoted\\"")').status).toBe(0);
    expect(read(first)).toMatchObject({ result: { verdict: "PASS" }, setup: { model: "m1" }, check: { kind: "command" } });
    expect(read(first).output.text).toContain('ok "quoted"');
    const bad = path.join(dir, "bad.json");
    expect(cli("command", "--claim", "fails", "--out", bad, "--", process.execPath, "-e", "process.exit(4)").status).toBe(1);
    expect(read(bad).result).toEqual({ verdict: "FAIL", reason: "exit code 4, expected 0" });
  });

  it("writes CANNOT CHECK when the command cannot start", () => {
    const out = path.join(dir, "missing.json");
    const attempt = cli("command", "--claim", "missing command", "--out", out, "--", path.join(dir, "missing-executable"));
    expect(attempt.status).toBe(3);
    expect(read(out).result).toMatchObject({ verdict: "CANNOT CHECK", reason: expect.stringContaining("ENOENT") });
  });

  it("verify notices a changed capsule", () => {
    const changed = path.join(dir, "changed.json");
    writeFileSync(changed, JSON.stringify({ ...read(first), claim: "something else" }));
    const out = cli("verify", changed);
    expect(out.status).toBe(3);
    expect(out.stdout).toContain("CHANGED");
  });

  it("rerun shows the command and runs it only with --yes, as a child capsule", () => {
    const shown = cli("rerun", first);
    expect(shown.status).toBe(3);
    expect(shown.stderr).toContain("--yes");
    const child = path.join(dir, "child.json");
    execFileSync(process.execPath, [CLI, "rerun", first, "--yes", "--model", "m2", "--out", child], { stdio: "pipe" });
    expect(read(child)).toMatchObject({ parent: read(first).digest, check: read(first).check, setup: { model: "m2" }, result: { verdict: "PASS" } });
  });
});
