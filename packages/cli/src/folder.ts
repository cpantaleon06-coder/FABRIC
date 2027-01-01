// What the page may see of this computer: the folders in the person's home, their text files, the folders opened
// before, and the notebooks that a project's folder shares. Hidden files and folders are never listed or read.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const TEXT = /\.(md|txt|csv)$/i;
const LARGEST = 8 * 1024 * 1024;
const settings = (file: string) => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "fabric", file);
const keep = (file: string, value: unknown) => { mkdirSync(path.dirname(settings(file)), { recursive: true }); writeFileSync(settings(file), JSON.stringify(value), { mode: 0o600 }); };

// The real place, after links, inside the person's home or the open project.
function allowed(asked: unknown, project: string): string {
  if (typeof asked !== "string" || !path.isAbsolute(asked)) throw new Error("Choose a folder.");
  const real = realpathSync(asked);
  const inside = [realpathSync(os.homedir()), realpathSync(project)].some((top) => {
    const rest = path.relative(top, real);
    return rest === "" || !path.isAbsolute(rest) && !rest.split(path.sep).some((part) => part.startsWith("."));
  });
  if (!inside) throw new Error("Fabric only opens visible folders inside your home folder.");
  return real;
}

export function recent(): string[] {
  try { return JSON.parse(readFileSync(settings("recent.json"), "utf8")).filter((f: unknown) => typeof f === "string" && existsSync(f)); } catch { return []; }
}
export function remember(folder: string) {
  try { keep("recent.json", [folder, ...recent().filter((f) => f !== folder)].slice(0, 8)); } catch { /* only the list of recent folders is lost */ }
}
// Opened from an icon there is no folder: the last project, or a new folder called Fabric.
export function usualFolder(): string {
  const last = recent()[0];
  if (last) return last;
  const own = path.join(os.homedir(), "Fabric");
  mkdirSync(own, { recursive: true });
  return own;
}

// The address of the window that is open, readable only by this user, so that a second start shows that window.
export function rememberWindow(url: string) { try { keep("window.json", url); } catch { /* a second start then says that the port is in use */ } }
export async function openWindow(port: number): Promise<string | null> {
  try {
    const url = new URL(JSON.parse(readFileSync(settings("window.json"), "utf8")));
    if (url.origin !== `http://127.0.0.1:${port}`) return null;
    const r = await fetch(url.origin + "/api/board", { headers: { Authorization: "Bearer " + new URLSearchParams(url.hash.slice(1)).get("board") }, signal: AbortSignal.timeout(3000) });
    return r.ok ? url.href : null;
  } catch { return null; }
}

export function look(asked: unknown, project: string) {
  const folder = allowed(asked, project), home = realpathSync(os.homedir());
  const entries = readdirSync(folder, { withFileTypes: true }).filter((e) => !e.name.startsWith(".") && e.name !== "node_modules").sort((a, b) => a.name.localeCompare(b.name));
  const names = (keep: (e: (typeof entries)[0]) => boolean) => entries.filter(keep).slice(0, 300).map((e) => e.name);
  return { folder, up: folder === home || folder === realpathSync(project) && path.relative(home, folder).startsWith("..") ? null : path.dirname(folder), folders: names((e) => e.isDirectory()), files: names((e) => e.isFile() && TEXT.test(e.name)) };
}

export function readText(asked: unknown, project: string) {
  const file = allowed(asked, project), s = statSync(file);
  if (!s.isFile() || !TEXT.test(file)) throw new Error("Choose a TXT, MD or CSV file.");
  if (s.size > LARGEST) throw new Error("Choose a file under 8 MB.");
  return { name: path.basename(file), text: readFileSync(file, "utf8") };
}

export function chooseFolder(asked: unknown, project: string): string {
  const folder = allowed(asked, project);
  if (!statSync(folder).isDirectory()) throw new Error("Choose a folder.");
  return folder;
}

// Shared notebooks: one file each in .fabric/notebooks. Whoever has the folder (Drive, Dropbox, git) has them.
// `rev` is the hash of the file, so a person never saves over a change that they have not seen.
type Shared = { notebook: { id: string; goal: string }; by: string; at: string };
const place = (project: string) => path.join(project, ".fabric", "notebooks");
const ID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const revision = (text: string) => createHash("sha256").update(text).digest("hex");

function load(project: string, id: string): (Shared & { rev: string }) | null {
  try {
    const text = readFileSync(path.join(place(project), id + ".json"), "utf8"), s = JSON.parse(text);
    return s?.notebook?.id === id && typeof s.notebook.goal === "string" ? { notebook: s.notebook, by: String(s.by).slice(0, 60), at: String(s.at), rev: revision(text) } : null;
  } catch { return null; } // half written by a program that copies the folder: the next look finds it whole
}
export function listShared(project: string) {
  if (!existsSync(place(project))) return [];
  return readdirSync(place(project)).filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5))).slice(0, 500)
    .flatMap((f) => load(project, f.slice(0, -5)) ?? []).sort((a, b) => b.at.localeCompare(a.at))
    .map(({ notebook, by, at, rev }) => ({ id: notebook.id, goal: notebook.goal.slice(0, 200), by, at, rev }));
}
export const openShared = (project: string, id: unknown) => {
  const found = typeof id === "string" && ID.test(id) ? load(project, id) : null;
  if (!found) throw new Error("This notebook is no longer in the folder.");
  return found;
};
// Saves it if nobody changed it since `rev`. If somebody did, returns theirs and writes nothing.
export function saveShared(project: string, { notebook, by, rev }: any): { rev: string } | { theirs: ReturnType<typeof openShared> } {
  if (typeof notebook?.id !== "string" || !ID.test(notebook.id) || typeof notebook.goal !== "string") throw new Error("This is not a notebook.");
  const name = typeof by === "string" ? by.trim().slice(0, 60) : "";
  if (!name) throw new Error("Write your name first, so your team knows who changed it.");
  const now = load(project, notebook.id);
  if ((now?.rev ?? null) !== (rev ?? null) && now) return { theirs: now };
  const text = JSON.stringify({ notebook, by: name, at: new Date().toISOString() }, null, 1) + "\n";
  mkdirSync(place(project), { recursive: true });
  const file = path.join(place(project), notebook.id + ".json"), draft = path.join(place(project), `.${randomUUID()}.tmp`);
  writeFileSync(draft, text, { flag: "wx" });
  renameSync(draft, file);
  return { rev: revision(text) };
}
