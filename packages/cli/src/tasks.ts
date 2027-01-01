// The task board that agents share: a folder of small files, .fabric/tasks/<id>/, in the project they work on.
// On one computer every agent reads the same folder. A team shares it with git, like any other file.
//   task.json      what to do, and the command that decides if it is done
//   claim.json     who has it. The file system lets only one agent create it
//   work-N.json    a sealed capsule: the check, run by the agent that did the work
//   review-N.json  a sealed capsule: the same check of work-N, run again by another agent
// The state is always worked out from these files, never stored. Agent names are self-reported.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canonicalJson, verifyCapsule, type Capsule } from "@fabric/core";

export type Task = { fabric_task: 1; goal: string; check: { kind: "command"; command: string; expect_exit_code: number }; after: string[]; by: string; at: string };
export type TaskState = "open" | "waiting" | "taken" | "check failed" | "to review" | "disagreement" | "done" | "problem";
export type TaskView = { id: string; state: TaskState; task: Task | null; holder: string | null; work: Capsule | null; review: Capsule | null; next: number; note: string; since: string };

const BOARD = path.join(".fabric", "tasks");
// The board's commands run without a shell, so this is one program and its arguments, quoted as in JSON.
export const encodeCommand = (argv: string[]) => argv.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : JSON.stringify(a))).join(" ");
export const splitCommand = (command: string): string[] =>
  JSON.parse(`[${(command.match(/"(?:[^"\\]|\\.)*"|\S+/g) ?? []).map((t) => (t.startsWith('"') ? t : JSON.stringify(t))).join(",")}]`);
// A command a person typed. Shell symbols would be passed on as plain words, so they are refused.
export function normalCommand(command: unknown): string {
  if (typeof command !== "string" || !command.trim()) throw new Error("Give the command that decides if the task is done, such as pnpm test.");
  let argv: string[];
  try { argv = splitCommand(command); } catch { throw new Error("The command has a quote that does not close."); }
  if (command.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/[|&;<>`$']/)) throw new Error("Give one command without shell symbols. Put longer checks in a script, and use double quotes.");
  return encodeCommand(argv);
}
const text = (v: unknown, max: number) => typeof v === "string" && !!v.trim() && v.length <= max;
const write = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });

// The nearest folder up from here that has a board, as git finds its repository.
export function findProject(from: string): string | null {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, BOARD))) return dir;
    if (dir === path.dirname(dir)) return null;
  }
}

export async function addTask(project: string, input: Omit<Task, "fabric_task" | "at">): Promise<string> {
  const task = validTask({ fabric_task: 1, ...input, at: new Date().toISOString() });
  const known = (await readBoard(project)).map((v) => v.id);
  const missing = task.after.find((id) => !known.includes(id));
  if (missing) throw new Error(`No task ${missing} to wait for.`);
  const words = task.goal.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").split("-").filter(Boolean).slice(0, 4).join("-").slice(0, 32);
  const id = `${words || "task"}-${randomUUID().slice(0, 6)}`; // two computers can add tasks at once
  mkdirSync(path.join(project, BOARD), { recursive: true });
  mkdirSync(path.join(project, BOARD, id));
  write(path.join(project, BOARD, id, "task.json"), task);
  return id;
}

function validTask(t: any): Task {
  const ok = t?.fabric_task === 1 && text(t.goal, 2000) && t.check?.kind === "command" && text(t.check.command, 4000)
    && Number.isInteger(t.check.expect_exit_code) && Array.isArray(t.after) && t.after.every((a: unknown) => text(a, 100)) && text(t.by, 200);
  if (!ok) throw new Error("not a valid task: it needs a goal, a command and an exit code");
  return t;
}

async function readCapsule(file: string, task: Task): Promise<Capsule> {
  const v = await verifyCapsule(JSON.parse(readFileSync(file, "utf8")));
  if (!v.ok || !v.intact) throw new Error(`${path.basename(file)} changed after it was written`);
  // An easier check put in the task later, or a capsule from other work, must not count.
  if (canonicalJson(v.capsule.check) !== canonicalJson(task.check)) throw new Error(`${path.basename(file)} ran another check than the one in task.json`);
  return v.capsule;
}

// One task, before looking at the tasks it waits for.
async function readOne(dir: string, id: string): Promise<TaskView> {
  const view: TaskView = { id, state: "problem", task: null, holder: null, work: null, review: null, next: 1, note: "", since: "" };
  try {
    const names = readdirSync(dir);
    view.task = validTask(JSON.parse(readFileSync(path.join(dir, "task.json"), "utf8")));
    const last = Math.max(0, ...names.map((n) => Number(/^work-(\d+)\.json$/.exec(n)?.[1] ?? 0)));
    view.next = last + 1;
    if (names.includes("claim.json")) {
      const claim = (() => { try { return JSON.parse(readFileSync(path.join(dir, "claim.json"), "utf8")); } catch { return null; } })();
      if (!text(claim?.agent, 200)) throw new Error("claim.json cannot be read: two agents may have taken this task on different computers");
      view.holder = claim.agent;
      if (text(claim.at, 40)) view.since = claim.at;
    }
    if (last) view.work = await readCapsule(path.join(dir, `work-${last}.json`), view.task);
    if (last && names.includes(`review-${last}.json`)) {
      const review = await readCapsule(path.join(dir, `review-${last}.json`), view.task);
      if (review.parent !== view.work!.digest) throw new Error(`review-${last}.json is about other work`);
      if (review.author?.agent === view.work!.author?.agent) throw new Error("the same agent did the work and the review");
      view.review = review;
    }
    // Work left by an agent that gave the task up does not count for the next one.
    const mine = view.work?.author?.agent === view.holder || view.review ? view.work?.result.verdict : undefined;
    const theirs = view.review?.result.verdict;
    view.state = mine === "PASS" && theirs === "PASS" ? "done"
      : !view.holder ? "open"
      : !mine ? "taken"
      : mine !== "PASS" ? "check failed"
      : !theirs ? "to review" : "disagreement";
  } catch (err: any) { view.state = "problem"; view.note = err.message; }
  return view;
}

export async function readBoard(project: string): Promise<TaskView[]> {
  const root = path.join(project, BOARD);
  if (!existsSync(root)) return [];
  const views = await Promise.all(readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => readOne(path.join(root, e.name), e.name)));
  for (const v of views) {
    if (v.state !== "open") continue;
    const left = v.task!.after.filter((id) => views.find((o) => o.id === id)?.state !== "done");
    if (left.length) Object.assign(v, { state: "waiting", note: `after ${left.join(", ")}` });
  }
  return views.sort((a, b) => (a.task?.at ?? "").localeCompare(b.task?.at ?? "") || a.id.localeCompare(b.id));
}

// False when another agent was first: "wx" creates the file or fails, in one step.
export function claimTask(project: string, id: string, agent: string): boolean {
  try { write(path.join(project, BOARD, id, "claim.json"), { agent, at: new Date().toISOString() }); return true; }
  catch (err: any) { if (err.code === "EEXIST") return false; throw err; }
}
export const dropTask = (project: string, id: string) => rmSync(path.join(project, BOARD, id, "claim.json"));
export const saveRun = (project: string, id: string, kind: "work" | "review", n: number, capsule: Capsule) =>
  write(path.join(project, BOARD, id, `${kind}-${n}.json`), capsule);
