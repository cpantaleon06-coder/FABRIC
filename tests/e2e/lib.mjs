// Shared by the end-to-end checks: Chrome, a scripted model's stream, and PASS/FAIL lines.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

export const PROVIDER = "https://generativelanguage.googleapis.com/";
// The main site opens under a host name that is not loopback, as in production: the runtime
// then keeps the key in this origin's localStorage only. Chrome maps the name to its machine.
export const WEB = "http://web.fabric.test:4173/";

export function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const base = path.join(os.homedir(), ".cache", "ms-playwright");
  for (const d of (existsSync(base) ? readdirSync(base) : []).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
    const chrome = path.join(base, d, "chrome-linux64", "chrome");
    if (existsSync(chrome)) return chrome;
  }
  throw new Error("No Chrome found. Set CHROME.");
}

// Test-only flags: resolve web.fabric.test to the web machine, and give that http origin the
// secure context (WebCrypto) that https gives in production.
export const launch = () =>
  chromium.launch({
    executablePath: findChrome(),
    args: ["--host-resolver-rules=MAP web.fabric.test 127.0.0.1", "--unsafely-treat-insecure-origin-as-secure=http://web.fabric.test:4173"],
  });

export function sse(delta) {
  const finish = delta.tool_calls ? "tool_calls" : "stop";
  const chunks = [
    { model: "scripted", choices: [{ index: 0, delta, finish_reason: null }] },
    { model: "scripted", choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
  ];
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

// Answer the browser's provider requests with reply(body), which returns a delta.
export async function routeModel(context, reply) {
  await context.route(`${PROVIDER}**`, async (route) => {
    const req = route.request();
    if (req.url().endsWith("/models")) return route.fulfill({ json: { data: [{ id: "scripted" }] } });
    const body = JSON.parse(req.postData());
    // The official runtime streams; Fabric's own engine asks for one JSON reply.
    if (!body.stream) return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" }, json: { model: "scripted", choices: [{ index: 0, message: { role: "assistant", ...reply(body) } }] } });
    return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream", "Access-Control-Allow-Origin": "*" }, body: sse(reply(body)) });
  });
}

export const toolCall = (name, args, n = 1) => ({ tool_calls: [{ index: 0, id: `c${n}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });

export function lookupAnswer(content) {
  const receipt = JSON.parse(content);
  const { sku, unit_price_cents, supplier } = receipt.result ?? receipt;
  return JSON.stringify({ sku, unit_price_cents, supplier });
}

export function checker() {
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push(!!ok);
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
  };
  const finish = () => {
    const failed = results.filter((ok) => !ok).length;
    console.log(failed ? `\n${failed} check(s) failed.` : `\nAll ${results.length} checks pass.`);
    return failed ? 1 : 0;
  };
  return { check, finish, fail: () => results.push(false) };
}

export async function saveKey(page, url, key) {
  await page.goto(url);
  await page.locator("#ns-key").fill(key);
  await page.locator("#ns-apply").click();
  await page.waitForLoadState("load");
}

// The page's tools and their technical details are closed until a visitor opens them. Checks of a tool open them all.
// The notice was accepted before: on a phone it covers the button under it until then.
export const openTools = async (context) => {
  await context.addInitScript(() => { try { localStorage.setItem("fabric-terms", "2027-01-01"); } catch { /* a page without storage */ } });
  await context.addInitScript(() => new MutationObserver(() => document.querySelectorAll("details:is(.tool, .deep):not([open])").forEach((d) => { d.open = true; })).observe(document, { childList: true, subtree: true }));
};

// Every check that starts `fabric open` uses this: a home of its own, and stand-ins first on the PATH for the agents that
// Fabric looks for. So no check can start the real Claude Code or Codex of whoever runs it, or spend their account.
export function person(programs = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "fabric-person-")), bin = path.join(home, "bin");
  mkdirSync(bin);
  for (const name of ["claude", "codex"]) {
    writeFileSync(path.join(bin, name), `#!${process.execPath}\nconst fs = require("fs"), a = process.argv, text = fs.readFileSync(0, "utf8");\n${programs[name] ?? 'console.error("a stand-in"); process.exit(1);'}\n`);
    chmodSync(path.join(bin, name), 0o755);
  }
  return { home, env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), PATH: bin + path.delimiter + process.env.PATH } };
}
