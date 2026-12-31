// FABRIC's own regression run, in one command. It is not a certification: the official checker is
// one of its steps, and anyone can run that checker alone on the public sites (README, "Check it yourself").
//
//   pnpm install && pnpm judge:check        (CHROME=<path> picks another Chrome)
//
// It only orchestrates what the repository already has: pnpm test, typecheck, build and check,
// scripts/check/vm.sh and the e2e scripts. Its own checks are the preflight and what the two
// simulated machines really serve over HTTP. No API key is needed or read: in the browser checks
// a SCRIPTED model answers in the provider's place, so no live model runs.
//
// Each line of the report is PASS, FAIL or NOT TESTED. The exit code is 0 only when every line
// is PASS. Full output of each step: .cache/judge/.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VENDORED } from "../site/runtime.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOGS = path.join(ROOT, ".cache/judge");
const MACHINES = ["fabric-web", "fabric-partner"];
const SITES = [{ name: "web", url: "http://127.0.0.1:4173/" }, { name: "partner", url: "http://localhost:4174/" }];
const RUNTIME_FILES = ["index.js", "engine.js", "runner.js", "sandbox-worker.js", "generated/agent-runner.bundle.js"];
const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'"; // the spec's static hosting notes
const FAKE_KEY = "fabric-e2e-fake-key"; // how every key typed by the e2e scripts starts

// The report's line for each browser check, by the check's name; the first match wins.
const E2E = {
  "link.e2e.mjs": [["Partner interaction", /./]],
  "capsule.e2e.mjs": [["Capsules", /./]],
  "exec.e2e.mjs": [
    ["Discovery", /discover|another origin|passport|declined origin/],
    ["Receipt checks", /receipt/],
    ["Verification", /verifies the answer|claim|stage|human approval/],
    ["Browser execution", /./],
  ],
  "team.e2e.mjs": [["Agent team", /./]],
  "permission.e2e.mjs": [["Partner permission", /./]],
  "studio.e2e.mjs": [["Drafts with three agents", /./]],
  "open.e2e.mjs": [["Shared task board", /./]],
  "workspace.e2e.mjs": [["Storage migration", /^migration/], ["Workspace isolation", /^isolation/], ["Saved executions", /./]],
};
const ORDER = ["Environment", "Unit tests", "Type checking", "Build", "Official conformance", "Simulated machines", "Public files", "Runtime files", "CORS",
  "Discovery", "Browser execution", "Verification", "Receipt checks", "Partner interaction", "Partner permission", "Capsules", "Agent team", "Drafts with three agents", "Shared task board", "Saved executions", "Storage migration", "Workspace isolation", "No key in logs", "Cleanup"];

const count = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;
const summary = (checks) => {
  const bad = checks.filter((c) => !c.ok);
  return { status: bad.length || !checks.length ? "FAIL" : "PASS", detail: bad.length ? bad.map((c) => c.name).join("; ") : count(checks.length, "check") };
};

// Report lines for one e2e script, from its exit code and its PASS/FAIL output.
export function browserRows(script, code, out) {
  const checks = [...out.matchAll(/^(PASS|FAIL) {2}(.+)$/gm)].map((m) => ({ ok: m[1] === "PASS", name: m[2] }));
  const stopped = /^ERROR (.*)$/m.exec(out)?.[1] ?? (/^(All \d+ checks pass|\d+ check\(s\) failed)\.$/m.test(out) ? null : "it ended before its last check");
  const lines = E2E[script];
  return Object.fromEntries(lines.map(([line]) => {
    const mine = checks.filter((c) => lines.find(([, re]) => re.test(c.name))[0] === line);
    if (stopped && checks.length && !mine.length) return [line, { status: "NOT TESTED", detail: `${script} stopped early` }];
    if (stopped) return [line, { status: "FAIL", detail: `${script} stopped after ${count(mine.length, "check")} here: ${stopped}` }];
    const s = summary(mine);
    return [line, code !== 0 && !checks.some((c) => !c.ok) ? { status: "FAIL", detail: `${script} exited with ${code}` } : s];
  }));
}

// 0 only when every line of the report was run and passed.
export const exitCode = (rows) => (ORDER.every((line) => rows[line]?.status === "PASS") ? 0 : 1);

// Child processes get no key and no checker override from this shell.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/API_?KEY|TOKEN|SECRET|PASSWORD|^AGENTIC_WEB_REF$/i.test(k)));
Object.assign(env, { NO_COLOR: "1" });
delete env.FORCE_COLOR;

const running = new Set(); // children, each in its own process group so a stop also ends what it started
let interrupted = null;
const stop = (child) => { try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ } };

function run(name, cmd, args, minutes = 15) {
  if (interrupted) return Promise.resolve({ code: 1, out: "" });
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(cmd, args, { cwd: ROOT, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    const timer = setTimeout(() => { out += `\nStopped: no result in ${minutes} minutes.\n`; stop(child); }, minutes * 60_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => (out += `${e.message}\n`));
    child.on("close", (code) => {
      clearTimeout(timer);
      running.delete(child);
      writeFileSync(path.join(LOGS, `${name}.log`), out);
      resolve({ code: code ?? 1, out });
    });
  });
}

const quiet = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
const attempt = (f) => { try { return f(); } catch { return null; } };
const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer().once("error", () => resolve(false)).once("listening", () => s.close(() => resolve(true)));
  s.listen(port, "127.0.0.1");
});
const leftovers = () => MACHINES.filter((m) => attempt(() => quiet("docker", ["ps", "-aq", "--filter", `name=^${m}$`])));

// What this computer lacks. Each problem names the part it blocks: all, chrome, docker, ports or git.
async function preflight() {
  const problems = [], found = [];
  const need = (part, text) => problems.push({ part, text });
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 18)) found.push(`Node ${process.versions.node}`);
  else need("all", `Node 22.18 or newer is needed; this is ${process.versions.node}`);
  const pnpm = attempt(() => quiet("pnpm", ["--version"]));
  if (pnpm) found.push(`pnpm ${pnpm}`);
  else need("all", "pnpm is not available (https://pnpm.io/installation)");
  if (!["apps/web/node_modules/vite", "tests/e2e/node_modules/playwright-core", "tests/bench/node_modules/vitest"].every((d) => existsSync(path.join(ROOT, d)))) need("all", "dependencies are not installed: run `pnpm install --frozen-lockfile`");
  if (!attempt(() => quiet("git", ["--version"]))) need("git", "git is not available: it fetches the official checker");

  if (!problems.some((p) => p.part === "all")) {
    try {
      const { findChrome } = await import("../../tests/e2e/lib.mjs");
      const chrome = findChrome();
      const version = quiet(chrome, ["--version"]);
      if (Number(version.match(/(\d+)\./)?.[1]) < 120) throw new Error(`${version} is too old: the official checker needs Chrome 120 or newer.`);
      // Start it once with its sandbox on, as the official checker does.
      const profile = mkdtempSync(path.join(os.tmpdir(), "fabric-judge-"));
      try {
        quiet(chrome, ["--headless=new", "--disable-gpu", `--user-data-dir=${profile}`, "--dump-dom", "about:blank"], { timeout: 30_000 });
      } catch (e) {
        throw new Error(`${chrome} does not start${/sandbox/i.test(e.stderr ?? "") ? " with its sandbox on (Ubuntu's AppArmor blocks it for Playwright's Chromium). Install Google Chrome and set CHROME=/usr/bin/google-chrome" : `: ${(e.stderr || e.message).trim().split("\n")[0]}`}`);
      } finally {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
      }
      env.CHROME = chrome;
      found.push(version);
    } catch (e) {
      need("chrome", `Chrome is unavailable. ${e.message.split("\n")[0].replace(/\.$/, "")}. To install one: pnpm dlx playwright install --with-deps chromium`);
    }
  }

  if (process.platform !== "linux") need("docker", "the simulated machines run this computer's own node binary in Linux containers, so they need Linux (or WSL2)");
  else if (!attempt(() => quiet("docker", ["--version"]))) need("docker", "Docker is not installed (https://docs.docker.com/engine/install/)");
  else if (!attempt(() => quiet("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 20_000 }))) need("docker", "Docker is installed but does not answer: start it, and check that your user may use it (`docker info`)");
  else {
    found.push(`Docker ${quiet("docker", ["info", "--format", "{{.ServerVersion}}"])}`);
    if (!attempt(() => quiet("curl", ["--version"]))) need("docker", "curl is not available: scripts/check/vm.sh uses it");
    // Never stop machines this command did not start.
    if (leftovers().length) need("docker", `${leftovers().join(" and ")} already exist: run \`scripts/check/vm.sh down\` first`);
  }
  for (const port of [4173, 4174]) if (!(await portFree(port))) need("ports", `port ${port} is in use: stop what uses it (scripts/check/vm.sh down, a preview or a dev server)`);
  return { problems, found };
}

// What the two machines serve, read over HTTP as another site would.
async function served() {
  const files = [], runtime = [], cors = [];
  const get = async (list, url, type) => {
    let r = null, body = Buffer.alloc(0), why = "";
    try { r = await fetch(url, { headers: { Origin: "https://other.example" }, credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10_000) }); body = Buffer.from(await r.arrayBuffer()); } catch (e) { why = e.cause?.code ?? e.message; }
    const kind = r?.headers.get("content-type") ?? "no type";
    const ok = r?.status === 200 && kind.startsWith(type) && body.length > 0;
    list.push({ ok, name: ok ? url : `${url}: ${r ? `${r.status}, ${kind}` : why}` });
    return { header: (h) => r?.headers.get(h) ?? null, body };
  };
  const open = (url, res) => cors.push({ ok: res.header("access-control-allow-origin") === "*", name: `${url} lets other sites read it` });
  const closed = (url, res) => cors.push({ ok: res.header("access-control-allow-origin") === null, name: `${url} has no CORS header` });
  const sha = (b) => createHash("sha256").update(b).digest("hex");

  for (const { url } of SITES) {
    closed(url, await get(files, url, "text/html"));
    const manifestUrl = new URL("agent-manifest.json", url).href;
    const manifest = await get(files, manifestUrl, "application/json");
    open(manifestUrl, manifest);
    const networks = attempt(() => JSON.parse(manifest.body).networks) ?? [];
    files.push({ ok: networks.length > 0, name: `${manifestUrl} names its networks` });
    for (const n of networks) {
      const networkUrl = new URL(n.hocon, manifestUrl).href;
      const network = await get(files, networkUrl, "application/json");
      open(networkUrl, network);
      const agents = attempt(() => JSON.parse(network.body).tools.map((t) => t.name)) ?? [];
      files.push({ ok: agents.includes(n.front_man), name: `${networkUrl} holds its front agent ${n.front_man}` });
    }
    const actionsUrl = new URL("site-actions.js", url).href;
    closed(actionsUrl, await get(files, actionsUrl, "text/javascript"));
    for (const f of RUNTIME_FILES) {
      const fileUrl = new URL(`runtime/${f}`, url).href;
      const res = await get(runtime, fileUrl, "text/javascript");
      runtime.push({ ok: sha(res.body) === sha(readFileSync(path.join(VENDORED, f))), name: `${fileUrl} is the vendored file` });
      closed(fileUrl, res);
      if (f === "sandbox-worker.js") runtime.push({ ok: res.header("content-security-policy") === WORKER_CSP, name: `${fileUrl} has the worker's Content-Security-Policy` });
    }
  }
  const facts = new URL("agent-facts.json", SITES[0].url).href;
  await get(files, facts, "application/json");
  const bridgeUrl = new URL("bridge/action-bridge.html", SITES[1].url).href;
  const bridge = await get(files, bridgeUrl, "text/html");
  files.push({ ok: !bridge.header("x-frame-options") && !/frame-ancestors/.test(bridge.header("content-security-policy") ?? ""), name: `${bridgeUrl} can be framed by the main site` });
  return { "Public files": summary(files), "Runtime files": summary(runtime), CORS: summary(cors) };
}

async function main() {
  rmSync(LOGS, { recursive: true, force: true });
  mkdirSync(LOGS, { recursive: true });
  const rows = {};
  const put = (line, row) => { rows[line] = row; console.log(`${row.status.padEnd(10)}  ${line}${row.detail ? `: ${row.detail}` : ""}`); };
  const tail = (name, out) => console.log(`${out.trim().split("\n").slice(-25).map((l) => `    | ${l}`).join("\n")}\n    Full output: ${path.relative(ROOT, path.join(LOGS, `${name}.log`))}`);
  const step = async (line, name, args, detail) => {
    console.log(`...         ${line} (pnpm ${args.join(" ")})`);
    const { code, out } = await run(name, "pnpm", args);
    if (interrupted) return; // reported as not tested
    const text = detail(out);
    put(line, code === 0 && text ? { status: "PASS", detail: text } : { status: "FAIL", detail: `pnpm ${args.join(" ")} ${code === 0 ? "reported no result" : `exited with ${code}`}` });
    if (rows[line].status === "FAIL") tail(name, out);
  };
  const skip = (lines, why) => { for (const line of lines) if (!rows[line]) put(line, { status: "NOT TESTED", detail: why }); };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { interrupted = signal; console.log(`\n${signal}: stopping and cleaning up.`); running.forEach(stop); });

  console.log("FABRIC judge check. No API key is used; a scripted model answers in the browser checks.\n");
  let started = false;
  try {
    const { problems, found } = await preflight();
    const blocked = (...parts) => problems.find((p) => p.part === "all" || parts.includes(p.part))?.text;
    put("Environment", problems.length ? { status: "FAIL", detail: problems.map((p) => p.text).join("\n              ") } : { status: "PASS", detail: found.join(", ") });

    if (blocked()) skip(["Unit tests", "Type checking", "Build"], blocked());
    else await Promise.all([ // none of the three reads what another writes
      step("Unit tests", "test", ["test"], (out) => { const n = [...out.matchAll(/Tests\s+(\d+) passed/g)].reduce((a, m) => a + Number(m[1]), 0); return n && `${count(n, "test")} passed`; }),
      step("Type checking", "typecheck", ["typecheck"], () => "no errors"),
      step("Build", "build", ["build"], () => "production build, with the vendored runtime"),
    ]);
    const built = rows.Build?.status === "PASS" ? null : "the build did not pass";

    const noChecker = built ?? blocked("git", "chrome", "ports");
    if (noChecker) skip(["Official conformance"], noChecker);
    else await step("Official conformance", "conformance", ["check"], (out) => [...out.matchAll(/^Result: PASS/gm)].length === SITES.length && `both sites PASS on checker ${out.match(/checker ([0-9a-f]+)/)?.[1]}`);

    const noMachines = built ?? blocked("docker", "ports") ?? interrupted;
    if (noMachines) skip(["Simulated machines"], noMachines);
    else {
      console.log("...         Simulated machines (scripts/check/vm.sh up)");
      started = true; // from here on, cleanup stops them, even if "up" fails halfway
      const { code, out } = await run("machines", "scripts/check/vm.sh", ["up"]);
      const up = MACHINES.filter((m) => attempt(() => quiet("docker", ["inspect", "-f", "{{.State.Running}}", m])) === "true");
      if (!interrupted) put("Simulated machines", code === 0 && up.length === 2 ? { status: "PASS", detail: "main site and partner, each in its own container" } : { status: "FAIL", detail: `scripts/check/vm.sh up exited with ${code}; running: ${up.join(", ") || "none"}` });
      if (rows["Simulated machines"]?.status === "FAIL") tail("machines", out + MACHINES.map((m) => `\n${m}: ${attempt(() => quiet("docker", ["logs", "--tail", "5", m], { stdio: ["ignore", "pipe", "inherit"] })) ?? "no log"}`).join(""));
    }
    const down = rows["Simulated machines"]?.status === "PASS" ? null : "the simulated machines are not running";
    if (!down && !interrupted) for (const [line, row] of Object.entries(await served())) put(line, row);

    const noBrowser = down ?? blocked("chrome");
    if (!noBrowser) {
      console.log("...         Browser checks (tests/e2e/, scripted model), each in its own browser");
      await Promise.all(Object.keys(E2E).map(async (script) => {
        const { code, out } = await run(script.replace(".mjs", ""), process.execPath, [`tests/e2e/${script}`]);
        if (interrupted) return;
        const lines = browserRows(script, code, out);
        for (const [line, row] of Object.entries(lines)) put(line, row);
        if (Object.values(lines).some((r) => r.status !== "PASS")) tail(script.replace(".mjs", ""), out);
      }));
      const logs = [LOGS, path.join(ROOT, ".cache/vm-logs")].flatMap((d) => readdirSync(d).map((f) => path.join(d, f)));
      if (!interrupted) put("No key in logs", summary(logs.map((f) => ({ ok: !readFileSync(f, "utf8").includes(FAKE_KEY), name: `${path.relative(ROOT, f)}${readFileSync(f, "utf8").includes(FAKE_KEY) ? " holds the test key" : ""}` }))));
    }
    skip(ORDER.filter((l) => l !== "Cleanup"), interrupted ? `stopped by ${interrupted}` : noBrowser);
  } catch (error) {
    console.log(`Unexpected error: ${error.stack}`);
    skip(ORDER.filter((l) => l !== "Cleanup"), "the command itself failed");
  } finally {
    if (started) attempt(() => quiet("scripts/check/vm.sh", ["down"]));
    const left = started ? leftovers() : [];
    const busy = started ? (await Promise.all([4173, 4174].map(async (p) => ((await portFree(p)) ? null : p)))).filter(Boolean) : [];
    put("Cleanup", left.length || busy.length ? { status: "FAIL", detail: `still there: ${[...left, ...busy.map((p) => `port ${p}`)].join(", ")}. Run scripts/check/vm.sh down` } : { status: "PASS", detail: started ? "both machines removed, ports 4173 and 4174 free" : "no machine was started" });
  }

  console.log("\n================ FABRIC judge check: report ================");
  for (const status of ["PASS", "FAIL", "NOT TESTED"]) {
    const lines = ORDER.filter((l) => rows[l].status === status);
    console.log(`\n${status} (${lines.length})`);
    for (const l of lines) console.log(`  ${l.padEnd(22)}${rows[l].detail}`);
  }
  console.log(`
Outside this command, never tested by it:
  Live model            the browser checks use a scripted model, and the official checker skips its real model request
  Production hosting    the sites run on this computer over HTTP; see docs/operate/deployment.md`);
  const code = exitCode(rows);
  console.log(`\nResult: ${code ? "FAIL. At least one line above failed or was not tested." : "PASS. Every line above was run and passed."}`);
  process.exit(code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
