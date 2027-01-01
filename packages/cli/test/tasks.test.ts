import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normalCommand, readBoard } from "../src/tasks.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const project = () => mkdtempSync(path.join(os.tmpdir(), "fabric-board-"));
const fabric = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [CLI, "task", ...args], { cwd, encoding: "utf8" });
// Done when the file "answer" says 42.
const CHECK = [process.execPath, "-e", 'process.exit(require("fs").readFileSync("answer","utf8")==="42"?0:1)'];
const add = (cwd: string, goal: string, ...options: string[]) => fabric(cwd, "add", goal, ...options, "--", ...CHECK).stdout.trim();
const answer = (cwd: string, value: string) => writeFileSync(path.join(cwd, "answer"), value);
const state = async (cwd: string, id: string) => (await readBoard(cwd)).find((v) => v.id === id)!;

describe("the shared task board", () => {
  it("is done only when a second agent passes the same check", async () => {
    const dir = project(), id = add(dir, "Find the answer"), next = add(dir, "Use the answer", "--after", id);
    expect(await state(dir, next)).toMatchObject({ state: "waiting" });
    expect(fabric(dir, "take", "--agent", "claude-code").stdout).toContain("Find the answer");
    expect(fabric(dir, "take", "--agent", "codex").status).toBe(3); // one is taken, the other waits
    expect(fabric(dir, "done", id, "--agent", "codex", "--yes").stderr).toContain("claude-code has this task");

    answer(dir, "41");
    expect(fabric(dir, "done", id, "--agent", "claude-code", "--yes").status).toBe(1);
    expect((await state(dir, id)).state).toBe("check failed");
    answer(dir, "42");
    const preview = fabric(dir, "done", id, "--agent", "claude-code");
    expect([preview.status, (await state(dir, id)).state]).toEqual([3, "check failed"]); // shown, not run
    expect(fabric(dir, "done", id, "--agent", "claude-code", "--yes").status).toBe(0);
    expect((await state(dir, id)).state).toBe("to review");

    expect(fabric(dir, "check", id, "--agent", "claude-code", "--yes").stderr).toContain("Another agent must check it");
    expect(fabric(dir, "check", id, "--agent", "codex", "--yes").status).toBe(0);
    const done = await state(dir, id);
    expect(done).toMatchObject({ state: "done", review: { parent: done.work!.digest, author: { agent: "codex" } } });
    expect((await state(dir, next)).state).toBe("open");
    expect(JSON.stringify(done)).not.toContain('"text"'); // no log on the shared board
  }, 30_000);

  it("sends the work back when it fails for the second agent", async () => {
    const dir = project(), id = add(dir, "Works on my computer");
    fabric(dir, "take", id, "--agent", "a"); answer(dir, "42"); fabric(dir, "done", id, "--agent", "a", "--yes");
    answer(dir, "0");
    expect(fabric(dir, "check", id, "--agent", "b", "--yes").status).toBe(1);
    expect((await state(dir, id)).state).toBe("disagreement");
    answer(dir, "42");
    expect(fabric(dir, "done", id, "--agent", "a", "--yes").status).toBe(0);
    expect((await state(dir, id)).state).toBe("to review"); // the new work needs its own review
    expect(fabric(dir, "check", id, "--agent", "b", "--yes").status).toBe(0);
    expect((await state(dir, id)).state).toBe("done");
  }, 30_000);

  it("gives each task to one agent when many ask at the same time", async () => {
    const dir = project(), agents = Array.from({ length: 8 }, (_, i) => `agent-${i}`);
    for (let i = 0; i < 5; i++) add(dir, `Task ${i}`);
    const codes = await Promise.all(agents.map((a) => new Promise<number | null>((resolve) => spawn(process.execPath, [CLI, "task", "take", "--agent", a], { cwd: dir, stdio: "ignore" }).on("exit", resolve))));
    expect(codes.filter((c) => c === 0)).toHaveLength(5);
    const holders = (await readBoard(dir)).map((v) => v.holder);
    expect(new Set(holders).size).toBe(5);
    expect(holders).not.toContain(null);
  }, 30_000);

  it("does not count an easier check, an edited result or a broken claim", async () => {
    const dir = project(), id = add(dir, "Keep the check"), folder = path.join(dir, ".fabric/tasks", id);
    fabric(dir, "take", id, "--agent", "a"); answer(dir, "42"); fabric(dir, "done", id, "--agent", "a", "--yes");
    fabric(dir, "check", id, "--agent", "b", "--yes");
    const change = async (file: string, from: string, to: string) => {
      const f = path.join(folder, file), before = readFileSync(f, "utf8");
      expect(before).toContain(from);
      writeFileSync(f, before.replace(from, to));
      const v = await state(dir, id);
      writeFileSync(f, before);
      return [v.state, v.note];
    };
    expect(await change("task.json", '"expect_exit_code": 0', '"expect_exit_code": 1')).toEqual(["problem", expect.stringContaining("another check")]);
    expect(await change("work-1.json", '"exit code 0"', '"exit code 0!"')).toEqual(["problem", expect.stringContaining("changed after")]);
    expect(await change("claim.json", "{", "<<<<<<< HEAD\n{")).toEqual(["problem", expect.stringContaining("two agents")]);
    expect((await state(dir, id)).state).toBe("done");
  });

  it("opens a task again when its agent gives it up, and does not reuse the old work", async () => {
    const dir = project(), id = add(dir, "Give up");
    fabric(dir, "take", id, "--agent", "a"); answer(dir, "0"); fabric(dir, "done", id, "--agent", "a", "--yes");
    expect(fabric(dir, "drop", id, "--agent", "b").status).toBe(3);
    expect(fabric(dir, "drop", id, "--agent", "a").status).toBe(0);
    expect((await state(dir, id)).state).toBe("open");
    fabric(dir, "take", id, "--agent", "b");
    expect((await state(dir, id)).state).toBe("taken");
  });

  it("does not keep a check that could not run", async () => {
    const dir = project(), id = fabric(dir, "add", "No such program", "--", "./missing-program").stdout.trim();
    fabric(dir, "take", id, "--agent", "a");
    expect(fabric(dir, "done", id, "--agent", "a", "--yes").stderr).toContain("Not recorded");
    expect((await state(dir, id)).state).toBe("taken");
  });

  it("refuses what is not one plain command, and unknown tasks", () => {
    expect(normalCommand('node  -e "a && b"')).toBe('node -e "a && b"');
    for (const bad of ["", "a && b", "a | b", "a > b", "echo $HOME", 'say "x', "echo 'a b'"]) expect(() => normalCommand(bad)).toThrow();
    expect(fabric(project(), "add", "x", "--after", "nothing", "--", "true").stderr).toContain("No task nothing");
  });
});

describe("fabric open", () => {
  it("shows the board only to the page it opened, and never runs a command", async () => {
    const dir = project(), web = fileURLToPath(new URL("../../../apps/web/dist/index.html", import.meta.url));
    const made = (() => { try { readFileSync(web); return false; } catch { mkdirSync(path.dirname(web), { recursive: true }); writeFileSync(web, "<!doctype html>"); return true; } })();
    const port = 20_000 + (process.pid % 20_000), base = `http://127.0.0.1:${port}`;
    const env = { ...process.env, XDG_CONFIG_HOME: project() };
    const app = spawn(process.execPath, [CLI, "open", dir, "--port", String(port), "--no-browser"], { env, stdio: ["ignore", "pipe", "inherit"] });
    try {
      const url = await new Promise<string>((resolve, reject) => { app.stdout.on("data", (d) => resolve(/Open (\S+)/.exec(String(d))![1])); app.on("exit", () => reject(new Error("it stopped"))); });
      const headers = { Authorization: `Bearer ${new URL(url).hash.replace("#board=", "")}` };
      const post = (body: unknown) => fetch(`${base}/api/board`, { method: "POST", headers, body: JSON.stringify(body) });
      expect((await fetch(`${base}/`)).status).toBe(200);
      expect((await fetch(`${base}/api/board`)).status).toBe(401);
      expect((await fetch(`http://localhost:${port}/api/board`, { headers }).catch(() => ({ status: 403 }))).status).toBe(403);
      expect((await post({ goal: "Leave a mark", command: `${process.execPath} -e "require('fs').writeFileSync('ran','')"` })).status).toBe(201);
      expect((await post({ goal: "Two commands", command: "a && b" })).status).toBe(400);
      expect(await (await fetch(`${base}/api/board`, { headers })).json()).toMatchObject({ project: path.basename(dir), tasks: [{ state: "open", task: { goal: "Leave a mark" } }] });
      expect(readdirSync(dir)).toEqual([".fabric"]);
      const again = (XDG_CONFIG_HOME: string) => spawnSync(process.execPath, [CLI, "open", dir, "--port", String(port), "--no-browser"], { encoding: "utf8", env: { ...env, XDG_CONFIG_HOME } });
      expect(again(env.XDG_CONFIG_HOME).stdout.trim()).toBe("Open " + url);
      const other = again(project());
      expect([other.status, other.stderr]).toEqual([3, expect.stringContaining("is in use")]);
    } finally { app.kill(); if (made) rmSync(path.dirname(web), { recursive: true }); }
  }, 30_000);
});
