// Starts the team harness (packages/harness, Python) and passes it requests, one JSON line each way.
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";

const MISSING = "The team of agents needs Python 3.10 or newer. The rest of Fabric works without it.";
type Waiting = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export function harness(folder: string, project: string) {
  let child: ChildProcess | null = null, last = 0;
  const waiting = new Map<number, Waiting>();
  // Started by the first request, and again after it stopped.
  function start(): ChildProcess {
    const c = spawn("python3", [path.join(folder, "main.py"), project], { cwd: folder, stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    const gone = (why: string) => { if (child !== c) return; child = null; for (const w of waiting.values()) w.reject(new Error(why)); waiting.clear(); };
    c.on("error", () => gone(MISSING));
    c.on("exit", (code) => gone(code === 1 ? MISSING + " The terminal may say more." : "The team harness stopped. Try again."));
    c.stdin!.on("error", () => {}); // the exit says why
    createInterface({ input: c.stdout! }).on("line", (line) => {
      const { id, result, error } = JSON.parse(line);
      const w = waiting.get(id);
      waiting.delete(id);
      if (error) w?.reject(new Error(error)); else w?.resolve(result ?? null);
    });
    return c;
  }
  return {
    ask: (method: unknown, params: unknown) => new Promise((resolve, reject) => {
      child ??= start();
      const id = ++last;
      waiting.set(id, { resolve, reject });
      child.stdin!.write(JSON.stringify({ id, method, params: params ?? {} }) + "\n");
    }),
    close: () => { child?.kill(); },
  };
}
