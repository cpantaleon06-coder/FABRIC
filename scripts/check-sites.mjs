// Run the official conformance checker on both sites, served on this machine.
//
// Usage (from the repo root): node scripts/check-sites.mjs
//   CHROME=<path>          Chrome 120+ for the page checks (default: Playwright's Chromium).
//   AGENTIC_WEB_REF=<ref>  Checker commit (default: the runtime's commit in vendor/agentic-web/runtime/SOURCE.md).
//
// It builds apps/web, serves apps/web/dist on 127.0.0.1:4173 and apps/partner on :4174 with
// the spec repo's own static server, so the CORS headers match a real host. No API key is
// read: the checker stands in for the model, so it skips the real model request (P2).
// Exit code 0 only when every site's result is PASS.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, differences, publish, VENDORED } from "./runtime.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CACHE = path.join(ROOT, ".cache", "agentic-web");
const SITES = [
  { name: "web", dir: path.join(ROOT, "apps/web/dist"), port: 4173 },
  { name: "partner", dir: path.join(ROOT, "apps/partner"), port: 4174 },
];

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", ...opts });

function vendoredCommit() {
  const source = readFileSync(path.join(VENDORED, "SOURCE.md"), "utf8");
  const commit = source.match(/commit\s+`([0-9a-f]{40})`/)?.[1]; // the first commit named is agentic-web's
  if (!commit) throw new Error("No commit found in vendor/agentic-web/runtime/SOURCE.md.");
  return commit;
}

function fetchChecker(ref) {
  if (!existsSync(path.join(CACHE, ".git"))) {
    run("git", ["clone", "--quiet", "https://github.com/cognizant-ai-labs/agentic-web.git", CACHE]);
  }
  run("git", ["-C", CACHE, "fetch", "--quiet", "origin"]);
  run("git", ["-C", CACHE, "checkout", "--quiet", "--detach", ref]);
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const base = path.join(os.homedir(), ".cache", "ms-playwright");
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => d.startsWith("chromium-")).sort().reverse() : [];
  for (const d of dirs) {
    const chrome = path.join(base, d, "chrome-linux64", "chrome");
    if (existsSync(chrome)) return chrome;
  }
  throw new Error("No Chrome found. Set CHROME, or run: pnpm dlx playwright install chromium");
}

// Resolve once the server prints its first line, so the checker never hits a closed port.
function serve(site) {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts/serve_site.mjs"), site.dir, "--port", String(site.port)], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`The ${site.name} server stopped (exit ${code}).`)));
    child.stdout.once("data", () => resolve(child));
  });
}

const commit = vendoredCommit();
const ref = process.env.AGENTIC_WEB_REF ?? commit;
fetchChecker(ref);
// The vendored runtime must be upstream's runtime folder at its recorded commit, plus SOURCE.md.
if (ref === commit) {
  const drift = differences(VENDORED, path.join(CACHE, "skills/agentify-website/runtime")).filter((d) => d !== "extra SOURCE.md");
  if (drift.length) throw new Error(`vendor/agentic-web/runtime differs from agentic-web at ${commit}:\n  ${drift.join("\n  ")}`);
  console.log(`vendor/agentic-web/runtime matches agentic-web ${commit.slice(0, 12)}.`);
}
const chrome = findChrome();
publish();
run("pnpm", ["--dir", path.join(ROOT, "apps/web"), "exec", "vite", "build", "--logLevel", "warn"]);
check([path.join(ROOT, "apps/web/dist/runtime"), path.join(ROOT, "apps/partner/runtime")]);

const servers = [];
let failed = 0;
try {
  for (const site of SITES) servers.push(await serve(site));
  for (const site of SITES) {
    const url = `http://127.0.0.1:${site.port}/`;
    console.log(`\n== ${site.name}: ${url} (checker ${ref.slice(0, 12)})`);
    let out = "";
    try {
      out = execFileSync(process.execPath, ["conformance/check_site.mjs", url, "--local-site", "--chrome", chrome], { cwd: CACHE, encoding: "utf8", env: { ...process.env, CONFORMANCE_GEMINI_API_KEY: "" } });
    } catch (error) {
      out = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    }
    for (const line of out.split("\n")) if (/^(FAIL|WARN|Result|Page check stopped|Check failed)/.test(line)) console.log(line);
    if (!/^Result: PASS/m.test(out)) failed++;
  }
} finally {
  for (const s of servers) s.kill();
}
console.log(failed ? `\n${failed} site(s) did not pass.` : "\nBoth sites pass.");
process.exit(failed ? 1 : 0);
