// Opt-in only. Sends a synthetic task to Gemini using the local .env key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { launch, PROVIDER } from "./lib.mjs";

process.loadEnvFile(".env");
const key = process.env.GEMINI_API_KEY;
assert.ok(key, "Set GEMINI_API_KEY in .env");
const browser = await launch();
const server = spawn(process.execPath, ["scripts/check/serve_site.mjs", "apps/web/dist", "--port", "0"]);
try {
  const lines = createInterface({ input: server.stdout });
  const { value } = await lines[Symbol.asyncIterator]().next();
  assert.match(value ?? "", /^Open http:\/\/127\.0\.0\.1:\d+/);
  const site = new URL(value.slice(5));
  const page = await browser.newPage();
  const calls = [];
  await page.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === site.origin) return route.continue();
    if (url.origin !== new URL(PROVIDER).origin) return route.abort();
    if (url.pathname.endsWith("/chat/completions")) calls.push(request.postDataJSON());
    return route.continue();
  });

  await page.goto(site.origin + "/?advanced");
  await page.getByText("Show all options").click();
  await page.getByText("Model settings", { exact: true }).click();
  await page.locator("#ns-key").fill(key);
  await Promise.all([page.waitForEvent("load"), page.locator("#ns-apply").click()]);
  await page.getByLabel("What do you need?").fill(
    "Kestrel has 41 parts in stock. A customer orders 12 at 1873 cents each. State total cents and remaining stock. Use digits without separators. Keep each response under 60 words."
  );
  await page.getByText("Get an answer", { exact: true }).click();
  const ready = page.getByText("Your answer", { exact: true });
  const error = page.locator("#studio [role=alert]");
  await ready.or(error).first().waitFor({ timeout: 250000 });
  if (await error.isVisible()) throw new Error(await error.innerText());
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.model === "gemini-3.5-flash-lite"));
  for (const role of ["Planner", "Reviewer"]) {
    const answer = await page.getByLabel(role + " answer").inputValue();
    assert.ok(answer.trim() && calls[2].messages[0].content.includes(JSON.stringify(answer)));
  }
  const draft = await page.getByLabel("Editor answer").inputValue();
  assert.ok(/\b22476\b/.test(draft) && /\b29\b/.test(draft));
  await page.reload();
  await ready.waitFor();
  assert.ok(await page.getByLabel("Editor answer").inputValue() === draft);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("Download task").click()]);
  const file = await readFile(await download.path(), "utf8");
  assert.ok(!file.includes(key) && JSON.parse(file).answers[2] === draft);
  console.log("PASS  Gemini default, both contributions, total, stock, reload and export");
} finally {
  server.kill();
  await browser.close();
}
