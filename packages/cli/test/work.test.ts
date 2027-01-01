import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { readBoard } from "../src/tasks.ts";
import { readWorkers } from "../src/work.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const project = () => mkdtempSync(path.join(os.tmpdir(), "fabric-work-"));
const add = (cwd: string, goal: string, file: string, ...options: string[]) =>
  spawnSync(process.execPath, [CLI, "task", "add", goal, ...options, "--", process.execPath, "check.cjs", file], { cwd, encoding: "utf8" }).stdout.trim();
// The check passes when the file says ok. The scripted agent is a program that gets the task as its last argument.
const files = (cwd: string, agent: string) => {
  writeFileSync(path.join(cwd, "check.cjs"), 'const t=require("fs").existsSync(process.argv[2])&&require("fs").readFileSync(process.argv[2],"utf8");console.log("found "+t);process.exit(t==="ok"?0:1)');
  writeFileSync(path.join(cwd, "agent.cjs"), `const fs=require("fs"),task=process.argv.at(-1),file=/check\\.cjs (\\S+)/.exec(task)[1];\n${agent}`);
};
const started: ReturnType<typeof spawn>[] = [];
afterEach(() => { for (const c of started.splice(0)) c.kill(); });
const start = (cwd: string, agent: string, ...options: string[]) => {
  const child = spawn(process.execPath, [CLI, "work", "--agent", agent, ...options, "--", process.execPath, "agent.cjs"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  started.push(child);
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { said += d; });
  return { child, said: () => said, end: new Promise<number | null>((resolve) => child.on("exit", resolve)) };
};
const until = async (ok: () => unknown) => { for (let i = 0; i < 200; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error("it did not happen in 10 seconds"); };
const states = async (cwd: string) => (await readBoard(cwd)).map((v) => v.state);

describe("fabric work", () => {
  it("two agents finish a chain of tasks with nobody at the keyboard", async () => {
    const dir = project();
    // Like an agent that asks something: it waits for the end of its input before it works.
    files(dir, 'process.stdin.on("data",()=>{}).on("end",()=>fs.writeFileSync(file,"ok"))');
    const a = add(dir, "First", "1"), b = add(dir, "Second", "2", "--after", a);
    add(dir, "Third", "3", "--after", b);
    const one = start(dir, "claude-code", "--yes"), two = start(dir, "codex", "--yes");
    expect([await one.end, await two.end]).toEqual([0, 0]);
    const board = await readBoard(dir);
    expect(board.map((v) => v.state)).toEqual(["done", "done", "done"]);
    for (const v of board) expect(new Set([v.work!.author!.agent, v.review!.author!.agent])).toEqual(new Set(["claude-code", "codex"]));
    expect(readWorkers(dir)).toEqual([]);
    expect(readFileSync(path.join(dir, ".fabric/workers/.gitignore"), "utf8")).toBe("*\n");
  }, 40_000);

  it("shows every command and runs nothing until the person agrees, and never a command that came later", async () => {
    const dir = project();
    files(dir, 'fs.writeFileSync(file,"ok")');
    add(dir, "First", "1");
    const look = start(dir, "a");
    expect(await look.end).toBe(3);
    expect(look.said()).toContain("agent.cjs"); expect(look.said()).toContain("check.cjs 1");
    expect([await states(dir), existsSync(path.join(dir, "1"))]).toEqual([["open"], false]);
    const w = start(dir, "a", "--yes");
    await until(async () => (await states(dir))[0] === "to review");
    add(dir, "Later", "2");
    await until(() => readWorkers(dir)[0]?.doing.includes("came after you agreed"));
    expect([await states(dir), existsSync(path.join(dir, "2"))]).toEqual([["to review", "open"], false]);
    const again = start(dir, "a", "--yes");
    expect(await again.end).toBe(3); expect(again.said()).toContain("already working here");
    w.child.kill(); expect(await w.end).toBe(130);
  }, 40_000);

  it("an agent that hangs is stopped with its programs, gives the task back and says why", async () => {
    const dir = project();
    files(dir, 'const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"]);fs.writeFileSync("pid",String(c.pid));setInterval(()=>{},1000)');
    add(dir, "First", "1");
    const w = start(dir, "slow", "--yes", "--minutes", "0.02");
    expect(await w.end).toBe(3);
    expect(await states(dir)).toEqual(["open"]);
    expect(readWorkers(dir)).toMatchObject([{ agent: "slow", doing: 'Working on "First"', stopped: expect.stringContaining("took more than 0.02 minutes") }]);
    const left = Number(readFileSync(path.join(dir, "pid"), "utf8"));
    await until(() => { try { process.kill(left, 0); return /^State:\s+Z/m.test(readFileSync(`/proc/${left}/status`, "utf8")); } catch { return true; } });
  }, 40_000);

  it("gives the agent what the check printed, and after three failures leaves the task to another agent", async () => {
    const dir = project();
    files(dir, 'fs.appendFileSync("prompts",task+"\\n=====\\n");fs.writeFileSync(file,"bad")');
    add(dir, "First", "1");
    const w = start(dir, "a", "--yes");
    await until(() => readWorkers(dir)[0]?.doing.includes("another agent must take"));
    expect(await states(dir)).toEqual(["open"]);
    const prompts = readFileSync(path.join(dir, "prompts"), "utf8").split("\n=====\n").filter(Boolean);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).not.toContain("found bad"); expect(prompts[2]).toContain("found bad");
    files(dir, 'fs.writeFileSync(file,"ok")');
    const b = start(dir, "b", "--yes");
    expect([await b.end, await w.end]).toEqual([0, 0]); // the first one can still check the work of the second
    expect((await readBoard(dir))[0].work!.author!.agent).toBe("b");
  }, 40_000);

  it("Ctrl+C gives the task back at once", async () => {
    const dir = project();
    files(dir, 'setInterval(()=>{},1000)');
    add(dir, "First", "1");
    const w = start(dir, "a", "--yes");
    await until(async () => (await states(dir))[0] === "taken" && readWorkers(dir)[0]?.doing.startsWith("Working"));
    w.child.kill("SIGINT");
    expect(await w.end).toBe(130);
    expect([await states(dir), readWorkers(dir)]).toEqual([["open"], []]);
  }, 40_000);

  it("a worker that vanished is not shown as working", () => {
    const dir = project(), gone = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim();
    mkdirSync(path.join(dir, ".fabric/workers"), { recursive: true });
    writeFileSync(path.join(dir, `.fabric/workers/${gone}.json`), JSON.stringify({ agent: "a", doing: "x", at: "", stopped: "" }));
    writeFileSync(path.join(dir, ".fabric/workers/1.json"), "{");
    expect(readWorkers(dir)).toMatchObject([{ agent: "a", stopped: "it ended without saying why" }]);
  });
});
