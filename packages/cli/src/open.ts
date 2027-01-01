// fabric open: the workspace on this computer, in the browser. It serves the built site and, beside it,
// the project's task board and its team of agents (packages/harness). The page can never run a command, and it reaches
// only what `local` below lists.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askAgent, findAgents } from "./agents.ts";
import { chooseFolder, listShared, look, openShared, readText, recent, remember, rememberWindow, saveShared } from "./folder.ts";
import { harness } from "./harness.ts";
import { addTask, normalCommand, readBoard } from "./tasks.ts";
import { readWorkers } from "./work.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
// In the installed package the sites are beside dist/; in this repository they are where they are built.
const packed = existsSync(path.join(here, "../web"));
const place = (inPackage: string, inRepo: string) => path.resolve(here, packed ? `../${inPackage}` : `../../../${inRepo}`);
const [SERVER, HARNESS, WEB] = [place("serve_site.mjs", "scripts/check/serve_site.mjs"), place("harness", "packages/harness"), place("web", "apps/web/dist")];

// The command that serves this page, for another terminal: the one on PATH can be older.
const quote = (s: string) => /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + s.replaceAll("'", "'\\''") + "'";
const self = [process.execPath, path.resolve(process.argv[1] ?? "")].map(quote).join(" ");

// The challenge's own site server, unchanged, in its own process. Resolves to its address once it listens.
function site(folder: string, args: string[], children: ChildProcess[]): Promise<string> {
  const child = spawn(process.execPath, [SERVER, folder, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  return new Promise((resolve, reject) => {
    let said = "";
    child.stderr!.on("data", (d) => { said += d; });
    child.stdout!.on("data", (d) => { const url = /Open (\S+)/.exec(String(d))?.[1]; if (url) resolve(url); });
    child.on("exit", () => reject(new Error(said.trim() || "the site server stopped")));
  });
}

const json = (res: http.ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(body));

async function read(req: http.IncomingMessage, most: number): Promise<any> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) { parts.push(part); size += part.length; if (size > most) throw new Error("This is too long."); }
  return JSON.parse(Buffer.concat(parts).toString());
}

async function board(req: http.IncomingMessage, res: http.ServerResponse, project: string) {
  if (req.method === "GET") return json(res, 200, { project: path.basename(project), tasks: await readBoard(project), workers: readWorkers(project) });
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const { goal, command, after = [] } = await read(req, 20_000);
    json(res, 201, { id: await addTask(project, { goal, check: { kind: "command", command: normalCommand(command), expect_exit_code: 0 }, after, by: "workspace page" }) });
  } catch (err: any) { json(res, 400, { error: err.message }); }
}

// The hosted site's free model (apps/web/model-service.js), so that the page works without a key, as the team does.
// Not when the person chose a model for this project: then nothing goes to that service.
const FREE = { url: "https://fabric-kestrel.pages.dev/api/v1", model: "@cf/openai/gpt-oss-20b" };
export function usesFreeModel(project: string, env = process.env): boolean {
  if (env.FABRIC_MODEL_URL || env.FABRIC_MODEL || env.FABRIC_MODEL_KEY) return false;
  try { return !/^\s*(export\s+)?FABRIC_MODEL\w*[ \t]*=[ \t]*\S/m.test(readFileSync(path.join(project, ".env"), "utf8")); } catch { return true; }
}

// The same two changes that scripts/site/host-sites.mjs makes for the hosted site.
function published(file: string, host: string): unknown {
  const data = JSON.parse(readFileSync(path.join(WEB, file), "utf8"));
  if (file === "agent-manifest.json") Object.assign(data.llm_router, { base_url: `http://${host}/api/v1`, publisher_funded: true });
  else data.llm_config.model_name = FREE.model;
  return data;
}

async function chat(req: http.IncomingMessage, res: http.ServerResponse) {
  const stop = new AbortController();
  res.on("close", () => stop.abort());
  const body = JSON.stringify(await read(req, 32_000));
  // Nothing of the visitor goes along but the request itself.
  const r = await fetch(FREE.url + "/chat/completions", { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body, signal: stop.signal });
  res.writeHead(r.status, { "Content-Type": r.headers.get("Content-Type") ?? "application/json", "Cache-Control": "no-store" });
  for await (const part of r.body ?? []) res.write(part);
  res.end();
}

export async function openWorkspace(project: string, port: number): Promise<{ url: string; close: () => void }> {
  if (!existsSync(path.join(WEB, "index.html"))) throw new Error("The site is not built. Run pnpm build first.");
  const children: ChildProcess[] = [];
  const token = randomBytes(24).toString("base64url");
  const host = `127.0.0.1:${port}`;
  let team = harness(HARNESS, project);
  let free = usesFreeModel(project);
  remember(project);
  // What the page may ask of this computer, besides the board and the team.
  async function local(method: unknown, params: any, signal: AbortSignal): Promise<unknown> {
    switch (method) {
      case "info": return { folder: project, recent: recent().filter((f) => f !== project), agents: await findAgents(), command: self };
      case "ask": return { text: await askAgent(String(params.agent), String(params.prompt), signal) };
      case "look": return look(params.path ?? project, project);
      case "text": return readText(params.path, project);
      case "project": {
        const next = recent().includes(params.path) ? String(params.path) : chooseFolder(params.path, project);
        team.close();
        project = next; team = harness(HARNESS, project); free = usesFreeModel(project);
        remember(project);
        return { folder: project };
      }
      case "shared": return listShared(project);
      case "open": return openShared(project, params.id);
      case "save": return saveShared(project, params);
      default: throw new Error("unknown request");
    }
  }
  let files = "";
  const server = http.createServer((req, res) => {
    // Another site can point its own name at this computer; only this exact address is answered.
    if (req.headers.host !== host) return json(res, 403, { error: "Open the address that fabric open printed." });
    if (free && req.url === "/api/v1/chat/completions" && req.method === "POST") {
      // The runtime calls this without the token, so only this page's own origin may.
      if (req.headers.origin !== `http://${host}`) return json(res, 403, { error: "Only the workspace page can use this." });
      return void chat(req, res).catch((err) => { if (res.headersSent) res.destroy(); else res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }).end(err.message === "This is too long." ? err.message : "The free model did not answer. Try again, or add your own key in AI model settings."); });
    }
    if (free && req.method === "GET" && /^\/(agent-manifest|[\w-]+\.network)\.json$/.test(req.url!) && existsSync(path.join(WEB, req.url!))) return json(res, 200, published(req.url!.slice(1), host));
    if (req.url?.startsWith("/api/")) {
      if (req.headers.authorization !== `Bearer ${token}`) return json(res, 401, { error: "Open the address that fabric open printed." });
      if (req.url === "/api/local" && req.method === "POST") {
        const gone = new AbortController();
        res.on("close", () => gone.abort());
        return void read(req, 20_000_000).then(({ method, params }) => local(method, params ?? {}, gone.signal)).then((result) => json(res, 200, result), (err) => { if (!res.destroyed) json(res, 400, { error: err.message }); });
      }
      if (req.url === "/api/team" && req.method === "POST")
        return void read(req, 20_000_000).then(({ method, params }) => team.ask(method, params)).then((result) => json(res, 200, result), (err) => json(res, 400, { error: err.message }));
      if (req.url !== "/api/board") return json(res, 404, { error: "Not found" });
      return void board(req, res, project).catch((err) => json(res, 500, { error: err.message }));
    }
    if (!files) return json(res, 503, { error: "Fabric is starting." }); // an old tab can ask before the site is up
    const up = http.request(new URL(files), { path: req.url, method: req.method }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
    up.on("error", () => { if (!res.headersSent) json(res, 502, { error: "The site server stopped." }); else res.destroy(); });
    req.pipe(up);
  });
  const close = () => { server.close(); server.closeAllConnections(); team.close(); for (const c of children) c.kill(); };
  try {
    // First, so that a second window fails here, before anything else starts.
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    files = await site(WEB, ["--port", "0"], children);
  } catch (err: any) {
    close();
    throw err.code === "EADDRINUSE" ? new Error(`Port ${port} is in use. Close the other Fabric window, or whatever uses it.`) : err;
  }
  // After "#", so the token never reaches a server log or another site.
  const url = `http://${host}/?app#board=${token}`;
  rememberWindow(url);
  return { url, close };
}

export function openBrowser(url: string) {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(command, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}
