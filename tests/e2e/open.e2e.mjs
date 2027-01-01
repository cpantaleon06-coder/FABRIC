// fabric open in a real browser: two agents work from their own terminals while the page shows the board.
// Give the installed program with FABRIC_CLI; without it, this repository's own code runs.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checker, launch, person } from "./lib.mjs";

const cli = process.env.FABRIC_CLI ? [process.env.FABRIC_CLI] : [process.execPath, fileURLToPath(new URL("../../packages/cli/src/cli.ts", import.meta.url))];
const project = mkdtempSync(join(tmpdir(), "fabric-shop-"));
writeFileSync(join(project, "check.mjs"), 'import { readFileSync } from "node:fs";\nprocess.exit(readFileSync("price.txt", "utf8").trim() === "42.50" ? 0 : 1);\n');
const agent = (name, ...args) => spawnSync(cli[0], [...cli.slice(1), "task", ...args, "--agent", name], { cwd: project, encoding: "utf8" });
const { check, finish, fail } = checker();

const app = spawn(cli[0], [...cli.slice(1), "open", "--port", "4199", "--no-browser"], { cwd: project, env: person().env, stdio: ["ignore", "pipe", "inherit"] });
let browser;
const started = [];
try {
  const url = await new Promise((resolve, reject) => { app.stdout.on("data", (d) => resolve(/Open (\S+)/.exec(String(d))[1])); app.on("exit", () => reject(new Error("fabric open stopped"))); });
  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  await page.addInitScript(() => localStorage.setItem("fabric-seats", '["","",""]')); // this person chose the included model
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url.replace("?app", "?advanced")); // the tools under the notebook
  const column = (name) => page.getByRole("region", { name, exact: true });
  await page.getByRole("heading", { name: /^Tasks of fabric-shop-/ }).waitFor();

  await page.getByLabel("What must be done?").fill("Write the price of QK-12");
  await page.getByLabel("Which command shows that it is done?").fill("node check.mjs && rm price.txt");
  await page.getByRole("button", { name: "Add the task" }).click();
  await page.getByRole("alert").getByText("without shell symbols").waitFor();
  await page.getByLabel("Which command shows that it is done?").fill("node check.mjs");
  await page.getByRole("button", { name: "Add the task" }).click();
  await column("To do").getByText("Write the price of QK-12").waitFor();
  await page.getByLabel("What must be done?").fill("Send the quote");
  await page.getByLabel("Which command shows that it is done?").fill("node check.mjs");
  await page.getByLabel("Start after").selectOption({ label: "Write the price of QK-12" });
  await page.getByRole("button", { name: "Add the task" }).click();
  await column("To do").getByText("Waits: after").waitFor();
  check("a person adds two tasks on the page, and the second waits for the first", true);

  const origin = new URL(url).origin;
  const free = async (headers) => (await fetch(origin + "/api/v1/chat/completions", { method: "POST", headers, body: "{}" })).status;
  const manifest = await (await fetch(origin + "/agent-manifest.json")).json();
  check("the page uses the free model, and no other site can spend it", manifest.llm_router.publisher_funded === true && manifest.llm_router.base_url === origin + "/api/v1" && await free({}) === 403 && await free({ Origin: "https://example.com" }) === 403);

  const refusal = "The free model is unavailable to you until 00:00 UTC: you used today's 100 calls.";
  await page.route("**/api/v1/chat/completions", (r) => r.fulfill({ status: 429, contentType: "text/plain; charset=utf-8", body: refusal }));
  const drafts = page.locator("#drafts"); // the first screen's team would use the real service
  await page.getByText("Drafts, step by step", { exact: true }).click();
  await drafts.getByLabel("What do you need?").fill("Price of QK-12");
  await drafts.getByRole("button", { name: "Get an answer", exact: true }).click();
  await drafts.getByRole("alert").getByText(refusal).first().waitFor();
  check("when the free model refuses, the page says why", true);

  const board = page.locator("#board");
  await board.getByText("1 task is ready and no agent is connected.").waitFor();
  check("the page says when work is ready and nobody can take it", await board.getByText("work --agent codex -- codex exec").isVisible());

  const took = agent("claude-code", "take");
  const id = took.stdout.split(" ")[0];
  await column("In progress").getByText("claude-code has had it for a moment.").waitFor();
  writeFileSync(join(project, "price.txt"), "40.00\n");
  agent("claude-code", "done", id, "--yes");
  await column("In progress").getByText("it failed: exit code 1, expected 0").waitFor();
  writeFileSync(join(project, "price.txt"), "42.50\n");
  agent("claude-code", "done", id, "--yes");
  await column("To check").getByText("Another agent must run it too.").waitFor();
  check("the page follows the first agent: taken, wrong price, right price", true);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "board.png"), fullPage: true });

  const own = agent("claude-code", "check", id, "--yes");
  check("the agent that did the work cannot approve it", own.status === 3 && /Another agent must check it/.test(own.stderr));
  agent("codex", "check", id, "--yes");
  await column("Done").getByText("It passed for claude-code and for codex.").waitFor();
  await column("To do").getByText("Any agent can take it.").waitFor();
  check("the second agent's check finishes the task and frees the next one", true);

  // An agent that works by itself, and then another one: nobody types a command for each task.
  // 5 seconds of work, because the page reads the board every 2.
  const workers = ["claude-code", "codex"].map((name) => [name, () => spawn(cli[0], [...cli.slice(1), "work", "--agent", name, "--yes", "--", process.execPath, "-e", "setTimeout(()=>{},5000)"], { cwd: project, stdio: "ignore" })]);
  started.push(workers[0][1]());
  await board.getByText('claude-code: Working on "Send the quote"').waitFor();
  await board.getByText("claude-code cannot check its own work. Start a second agent below.").waitFor();
  check("the page shows who is working, and what is missing when one agent is not enough", true);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "board-worker.png"), fullPage: true });
  started.push(workers[1][1]());
  await column("Done").getByText("Send the quote").waitFor();
  check("two agents that work by themselves finish the board", true);

  await page.reload();
  await column("Done").getByText("Write the price of QK-12").waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  check("the board survives a reload and fits a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "board-phone.png"), fullPage: true });
  check("no page errors", !errors.length, errors.join("; "));
} catch (error) {
  console.log(`ERROR ${error.stack.slice(0, 600)}`);
  if (process.env.SHOTS) await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: join(process.env.SHOTS, "open-error.png") });
  fail();
} finally {
  for (const c of started) c.kill();
  await browser?.close();
  app.kill();
}
process.exit(finish());
