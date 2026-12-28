// End-to-end check of the link from the main site to the partner, and of what each site
// (tenant) can see of the other. Run it against the two simulated machines:
//
//   scripts/vm.sh up && pnpm --filter @fabric/e2e e2e
//
// A scripted model stands in for the AI provider (no key, no network beyond the two
// machines): the browser's requests to the provider are answered here. It checks that:
//   1. the consent card comes before any request to the partner, and the partner then runs
//      and answers from its own action, run in a frame on its own origin;
//   2. the visitor's key goes only to the provider, never to either site's machine;
//   3. the partner gets only the request: not the chat, not the main site's instructions,
//      and only its own action as a tool;
//   4. the key saved on the main site is not readable on the partner's origin. On loopback
//      hosts only, the runtime also mirrors it to a host cookie, which a site on the same host
//      name (another port) can read: so in production each site needs its own host name.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
// The main site opens under a host name that is not loopback, as in production: the runtime
// then keeps the key in this origin's localStorage only. Chrome maps the name to its machine.
const WEB = "http://web.fabric.test:4173/";
const LOOPBACK_WEB = "http://127.0.0.1:4173/";
const PARTNER = "http://localhost:4174/";
const SAME_HOST_PARTNER = "http://127.0.0.1:4174/";
const PROVIDER = "https://generativelanguage.googleapis.com/";
const KEY = "fabric-e2e-fake-key-7Q2W";
const MARKER = "ZX-MARKER-77"; // in the visitor's message only: it must never reach the partner
const LOGS = path.join(ROOT, ".cache/vm-logs");

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const base = path.join(os.homedir(), ".cache", "ms-playwright");
  for (const d of (existsSync(base) ? readdirSync(base) : []).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
    const chrome = path.join(base, d, "chrome-linux64", "chrome");
    if (existsSync(chrome)) return chrome;
  }
  throw new Error("No Chrome found. Set CHROME.");
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
};

// The scripted model. It tells the two agents apart by their published instructions.
const modelCalls = [];
function scriptedModel(body) {
  const system = JSON.stringify(body.messages.filter((m) => m.role === "system"));
  const toolMsg = [...body.messages].reverse().find((m) => m.role === "tool");
  const names = (body.tools ?? []).map((t) => t.function.name);
  const agent = system.includes("order desk of Ostrava Belts") ? "partner" : system.includes("Kestrel Parts") ? "main" : "other";
  modelCalls.push({ agent, names, messages: body.messages });
  const call = (name, args) => ({ tool_calls: [{ index: 0, id: `c${modelCalls.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  if (agent === "partner") {
    return toolMsg ? { content: `From Ostrava Belts: ${toolMsg.content}` } : call("website_get_lead_time", { sku: "LM-330" });
  }
  if (agent === "main") {
    if (toolMsg) return { content: `The supplier says: ${toolMsg.content}` };
    const tool = body.tools.find((t) => t.function.name === "ostrava_belts");
    if (!tool) return { content: "No partner tool offered." };
    const params = tool.function.parameters ?? {};
    const field = params.required?.[0] ?? Object.keys(params.properties ?? {})[0] ?? "request";
    return call("ostrava_belts", { [field]: "Lead time and minimum order for LM-330?" });
  }
  return { content: "unexpected agent" };
}

const sse = (delta) => {
  const finish = delta.tool_calls ? "tool_calls" : "stop";
  const chunks = [
    { model: "scripted", choices: [{ index: 0, delta, finish_reason: null }] },
    { model: "scripted", choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
  ];
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
};

const browser = await chromium.launch({
  executablePath: findChrome(),
  // Test-only flags: resolve web.fabric.test to the web machine, and give that http origin
  // the secure context (WebCrypto) that https gives in production.
  args: ["--host-resolver-rules=MAP web.fabric.test 127.0.0.1", "--unsafely-treat-insecure-origin-as-secure=http://web.fabric.test:4173"],
});
const context = await browser.newContext();
const requests = [];
const pageProblems = []; // printed only when the run fails
let consentAt = -1;
context.on("page", (p) => {
  p.on("pageerror", (e) => pageProblems.push(`pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") pageProblems.push(`${m.type()}: ${m.text()}`); });
  p.on("requestfailed", (r) => pageProblems.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ""}`));
  p.on("response", (r) => { if (r.status() >= 400) pageProblems.push(`HTTP ${r.status()}: ${r.url()}`); });
});
context.on("request", (r) => requests.push({ url: r.url(), headers: r.headers(), body: r.postData() ?? "", at: requests.length }));
await context.route(`${PROVIDER}**`, async (route) => {
  const req = route.request();
  if (req.url().endsWith("/models")) return route.fulfill({ json: { data: [{ id: "scripted" }] } });
  const reply = scriptedModel(JSON.parse(req.postData()));
  return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream", "Access-Control-Allow-Origin": "*" }, body: sse(reply) });
});

try {
  const page = await context.newPage();
  await page.goto(WEB);
  await page.locator("#ns-key").fill(KEY);
  await page.locator("#ns-apply").click();
  await page.locator("#ns-input").fill(`My order ref is ${MARKER}. What is the lead time for LM-330?`);
  await page.locator("#ns-send").click();

  // 1. The card comes first.
  const allow = page.locator('[data-d="allow"]');
  await allow.waitFor({ timeout: 30000 });
  const before = requests.filter((r) => r.url.startsWith(PARTNER));
  check("the consent card shows before any request to the partner", before.length === 0, before.map((r) => r.url).join(", "));
  const card = (await page.locator(".ns-consent").first().innerText().catch(() => "")).replace(/\s+/g, " ");
  check("the card names the partner", /Ostrava Belts/.test(card), card.slice(0, 160));
  consentAt = requests.length;
  await allow.click();

  const answer = page.locator(".ns-msg.bot", { hasText: "The supplier says" });
  await answer.waitFor({ timeout: 60000 });
  const text = await answer.innerText();
  check("the partner answers from its own action", /lead_time_days["\\: ]+9/.test(text) || text.includes("9"), text.slice(0, 200));
  const partnerReqs = requests.filter((r) => r.url.startsWith(PARTNER));
  check("the partner is contacted only after the visitor allows it", partnerReqs.length > 0 && partnerReqs.every((r) => r.at >= consentAt));
  check("the partner's action runs in its bridge, on its own origin", partnerReqs.some((r) => r.url.includes("/bridge/bridge-actions.js")));

  // 2. The key.
  const keyHolders = requests.filter((r) => JSON.stringify(r.headers).includes(KEY) || r.url.includes(KEY) || r.body.includes(KEY));
  const badKey = keyHolders.filter((r) => !r.url.startsWith(PROVIDER));
  check("the key goes only to the AI provider", keyHolders.length > 0 && badKey.length === 0, badKey.map((r) => r.url).join(", "));
  const partnerLog = readFileSync(path.join(LOGS, "fabric-partner.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const leaked = partnerLog.filter((l) => JSON.stringify(l).match(/"authorization":true|nsweb_byok/i));
  check("the partner's machine never received an Authorization header or the key cookie", partnerLog.length > 0 && leaked.length === 0, `${partnerLog.length} requests logged`);

  // 3. What the partner's agent saw.
  const partnerCalls = modelCalls.filter((c) => c.agent === "partner");
  const seen = JSON.stringify(partnerCalls.map((c) => c.messages));
  check("the partner's agent ran on the scripted model", partnerCalls.length >= 2, `${partnerCalls.length} calls`);
  check("the partner never sees the visitor's chat", partnerCalls.length > 0 && !seen.includes(MARKER));
  check("the partner never sees the main site's instructions", partnerCalls.length > 0 && !seen.includes("Kestrel Parts"));
  const offered = [...new Set(partnerCalls.flatMap((c) => c.names))];
  check("the partner gets only its own action, none of the main site's", offered.length > 0 && offered.every((n) => n === "website_get_lead_time"), offered.join(", "));

  const webLog = readFileSync(path.join(LOGS, "fabric-web.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  check("the main site's own machine never received the key either (no cookie off loopback)", webLog.length > 0 && !webLog.some((l) => JSON.stringify(l).match(/"authorization":true|nsweb_byok/i)), `${webLog.length} requests logged`);

  // 4. Tenants: what another origin can read of the key.
  const readKey = async (url) => {
    const p = await context.newPage();
    await p.goto(url);
    const found = await p.evaluate((key) => JSON.stringify(localStorage).includes(key) || decodeURIComponent(document.cookie).includes(key), KEY);
    await p.close();
    return found;
  };
  check("the partner's origin (another host name) cannot read the key", !(await readKey(PARTNER)));
  const loop = await context.newPage();
  await loop.goto(LOOPBACK_WEB);
  await loop.locator("#ns-key").fill(KEY);
  await loop.locator("#ns-apply").click();
  await loop.waitForTimeout(1000);
  await loop.close();
  const shared = await readKey(SAME_HOST_PARTNER);
  check("a site on the same host name, another port, CAN read the key (expected on loopback)", shared,
    "the runtime mirrors the key to a cookie on loopback hosts only; cookies ignore the port. In production each site needs its own host name.");
} catch (error) {
  // Show what the page and the model saw, then fail.
  const page = context.pages()[0];
  console.log("ERROR", error.message.split("\n")[0]);
  console.log("bot messages:", JSON.stringify(await page?.locator(".ns-msg").allInnerTexts().catch(() => [])).slice(0, 1500));
  console.log("model calls:", JSON.stringify(modelCalls.map((c) => ({ agent: c.agent, names: c.names }))));
  console.log("page problems:\n  " + (pageProblems.slice(0, 30).join("\n  ") || "none"));
  console.log("page:", page ? `${page.url()} | ${(await page.locator("#root").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 600)}` : "none");
  results.push(false);
} finally {
  await browser.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) failed.` : `\nAll ${results.length} checks pass.`);
process.exit(failed ? 1 : 0);
