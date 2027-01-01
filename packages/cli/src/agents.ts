// The AI programs that a person already has on this computer. Fabric finds them and asks them by itself: no key,
// no terminal. Each one answers with the account it is signed in to. It gets one text and gives one text back.
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type Agent = { id: string; name: string };
type Program = Agent & { bin: string; args: (answer: string) => string[]; read: (stdout: string, answer: string) => string };

const PROGRAMS: Program[] = [
  { id: "claude-code", name: "Claude Code", bin: "claude",
    // No tools and none of the person's own extensions: it can only write an answer.
    args: () => ["-p", "--tools", "", "--safe-mode", "--no-session-persistence", "--output-format", "json"],
    read: (stdout) => { const r = JSON.parse(stdout); if (r.is_error) throw new Error(String(r.result ?? "")); return String(r.result ?? ""); } },
  { id: "codex", name: "Codex", bin: "codex",
    // Its own settings are left out, so a hook or a question of theirs cannot stop it. The sign-in still works.
    args: (answer) => ["exec", "-s", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "plugins", "--color", "never", "-o", answer, "-"],
    read: (_, answer) => readFileSync(answer, "utf8") },
];
const OLLAMA = "http://127.0.0.1:11434";
const MINUTES = 5;
const LONGEST = 2_000_000; // characters of an answer

// A program opened from an icon does not get the folders that a terminal adds.
function folders(): string[] {
  const home = os.homedir(), nvm = path.join(home, ".nvm/versions/node");
  let versions: string[] = [];
  try { versions = readdirSync(nvm).map((v) => path.join(nvm, v, "bin")); } catch { /* no nvm */ }
  return [...(process.env.PATH ?? "").split(path.delimiter), path.dirname(process.execPath), path.join(home, ".local/bin"), "/usr/local/bin", "/opt/homebrew/bin", ...versions].filter(path.isAbsolute);
}
const find = (bin: string) => folders().map((f) => path.join(f, bin)).find((f) => { try { accessSync(f, constants.X_OK); return true; } catch { return false; } });

export async function findAgents(): Promise<Agent[]> {
  const programs = PROGRAMS.filter((p) => find(p.bin)).map(({ id, name }) => ({ id, name }));
  try {
    const { models } = await (await fetch(OLLAMA + "/api/tags", { signal: AbortSignal.timeout(1000) })).json();
    return [...programs, ...models.map((m: { name: string }) => ({ id: "ollama/" + m.name, name: `${m.name} (Ollama)` }))];
  } catch { return programs; }
}

const shorten = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").trim().slice(-300);

export async function askAgent(id: string, prompt: string, signal: AbortSignal): Promise<string> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(MINUTES * 60_000)]);
  if (id.startsWith("ollama/")) {
    const r = await fetch(OLLAMA + "/api/chat", { method: "POST", signal: stop, body: JSON.stringify({ model: id.slice(7), stream: false, messages: [{ role: "user", content: prompt }] }) })
      .catch(() => { throw new Error(stop.aborted ? `It took more than ${MINUTES} minutes.` : "Ollama is not open."); });
    const body: any = await r.json();
    if (!r.ok) throw new Error(shorten(String(body.error ?? r.status)));
    return String(body.message?.content ?? "").trim();
  }
  const program = PROGRAMS.find((p) => p.id === id), bin = program && find(program.bin);
  if (!program || !bin) throw new Error("This program is not on this computer.");
  const folder = mkdtempSync(path.join(os.tmpdir(), "fabric-agent-")); // empty: no project's instructions apply
  const answer = path.join(folder, "answer.txt");
  try {
    // Not this session's own variables, which make a program think that it runs inside another one.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE$|CLAUDE_CODE_|CODEX_(?!HOME)|FABRIC_)/.test(k)));
    env.PATH = folders().join(path.delimiter);
    const { code, stdout, stderr } = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(bin, program.args(answer), { cwd: folder, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
      const kill = () => { try { process.kill(-child.pid!, "SIGKILL"); } catch { /* it ended */ } };
      let stdout = "", stderr = "";
      child.stdout.on("data", (d) => { stdout += d; if (stdout.length > LONGEST) kill(); });
      child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
      child.stdin.on("error", () => {}); // the exit says why
      child.on("error", reject);
      child.on("close", (code) => { stop.removeEventListener("abort", kill); resolve({ code, stdout, stderr }); });
      if (stop.aborted) kill(); else stop.addEventListener("abort", kill, { once: true });
      child.stdin.end(prompt);
    });
    if (stop.aborted) throw new Error(signal.aborted ? "Stopped." : `It took more than ${MINUTES} minutes.`);
    let text = "", why = "";
    try { text = program.read(stdout, answer).trim(); } catch (err: any) { why = err instanceof SyntaxError || err.code === "ENOENT" ? "" : err.message; }
    if (code !== 0 || !text) throw new Error(shorten(why || stderr || stdout) || `It ended without an answer (code ${code}).`);
    return text;
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
