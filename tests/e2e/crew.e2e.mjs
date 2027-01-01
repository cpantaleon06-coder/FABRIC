// The team of agents in fabric open: the page, the Python harness and its memory, with a scripted model on this computer.
// Give the installed program with FABRIC_CLI; without it, this repository's own code runs.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checker, launch } from "./lib.mjs";

const cli = process.env.FABRIC_CLI ? [process.env.FABRIC_CLI] : [process.execPath, fileURLToPath(new URL("../../packages/cli/src/cli.ts", import.meta.url))];
const project = mkdtempSync(join(tmpdir(), "fabric-crew-"));
const sent = [];
let slow = false;
const reply = (name, data) => {
  if (name !== "Lead") return { answer: `${name}: <img src=x onerror="window.hacked=1"> 408 euros`, remember: name === "Critic" ? ["The buyer is Marta"] : [] };
  if (data.results) return { answer: "The visit costs 408 euros.", remember: ["password: hunter2"] };
  return { delegate: [{ to: "Analyst", task: "Work out the total cost of the student visit." }, { to: "Critic", task: "List the risks of the student visit." }, { to: "Nobody", task: "x" }] };
};
const model = http.createServer(async (req, res) => {
  let body = "";
  for await (const d of req) body += d;
  const prompt = JSON.parse(body).messages[0].content;
  const name = /^You are (.+?)\./.exec(prompt)[1], data = JSON.parse(prompt.split("\n").at(-1));
  sent.push({ name, data, key: req.headers.authorization });
  if (slow) await new Promise((r) => setTimeout(r, 8000));
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ model: "scripted", choices: [{ message: { content: JSON.stringify(reply(name, data)) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
});
await new Promise((r) => model.listen(0, "127.0.0.1", r));
writeFileSync(join(project, ".env"), `FABRIC_MODEL_URL=http://127.0.0.1:${model.address().port}/v1\nFABRIC_MODEL=scripted\nFABRIC_MODEL_KEY=fabric-e2e-fake-key-CR3W\n`);
const { FABRIC_MODEL, FABRIC_MODEL_KEY, FABRIC_MODEL_URL, ...env } = process.env;
const { check, finish, fail } = checker();

let app, browser;
const open = async () => {
  app = spawn(cli[0], [...cli.slice(1), "open", "--port", "4198", "--no-browser"], { cwd: project, env, stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise((resolve, reject) => { app.stdout.on("data", (d) => resolve(/Open (\S+)/.exec(String(d))[1])); app.on("exit", () => reject(new Error("fabric open stopped"))); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  const crew = page.locator("#crew");
  if (!await crew.locator("#crew-goal").isVisible()) await page.getByText("Agents that share work", { exact: true }).click();
  await crew.locator("#crew-goal").waitFor();
  return { page, url, crew, card: (name) => crew.getByRole("group", { name, exact: true }) };
};
const errors = [];
try {
  browser = await launch();
  let { page, url, crew, card } = await open();
  check("a project with its own model never uses the free one", !(await (await fetch(new URL("/agent-manifest.json", url))).json()).llm_router.publisher_funded);
  const start = () => crew.getByRole("button", { name: "Start the team" });

  await crew.locator("#crew-goal").fill("Plan the student visit");
  let asked = "";
  page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
  await start().click();
  check("the page names where the goal goes, and saying no sends nothing", asked.includes("http://127.0.0.1:") && !sent.length);

  page.on("dialog", (d) => d.accept());
  await start().click();
  await crew.locator("#crew-answer").waitFor();
  check("the lead shares the goal and answers with the results", await crew.locator("#crew-answer").textContent() === "The visit costs 408 euros." && sent.map((s) => s.name).sort().join() === "Analyst,Critic,Lead,Lead");
  check("what the rules refuse is shown", await crew.getByText('There is no agent "Nobody".').isVisible());
  check("the page checked the record that Python wrote", await crew.getByRole("alert").count() === 0);
  for (const d of await crew.locator("#crew-steps details").all()) await d.locator("summary").click();
  check("an answer cannot run code, and the page says nobody checked it", await crew.getByText("Nobody has checked this answer.").isVisible() && await page.evaluate(() => window.hacked === undefined));

  await card("Critic").getByText("The buyer is Marta").waitFor();
  check("each agent remembers by itself, without asking", await card("Critic").getByText("Past work (1)").isVisible() && await card("Analyst").getByText("Past work (1)").isVisible() && await card("Writer").getByText("Empty.").isVisible());
  check("a password is not remembered", await crew.locator("#crew-team").getByText("hunter2").count() === 0);

  sent.length = 0;
  await card("Critic").getByLabel("What it does").fill("Counts the umbrellas.");
  await page.close();
  app.kill();
  ({ page, url, crew, card } = await open()); // the program was closed: the memory is on disk
  page.on("dialog", (d) => d.accept());
  await card("Lead").getByLabel("Add a note").fill("Answer in one line");
  await card("Lead").getByRole("button", { name: "Add" }).click();
  await card("Lead").getByText("Answer in one line").waitFor();
  await crew.locator("#crew-goal").fill("Plan another visit");
  await start().click();
  await crew.locator("#crew-answer").waitFor();
  const of = (name) => sent.find((s) => s.name === name).data;
  check("after closing Fabric each agent has its own memory again", of("Critic").your_notes.join() === "The buyer is Marta" && of("Critic").your_past_work_not_checked[0].includes("risks of the student visit") && of("Lead").your_notes.join() === "Answer in one line");
  check("no agent gets another one's memory", !JSON.stringify(of("Analyst")).includes("Marta") && !JSON.stringify(of("Lead")).includes("Marta"));
  await card("Critic").getByRole("button", { name: "Forget: The buyer is Marta" }).click();
  await card("Critic").getByText("The buyer is Marta").waitFor({ state: "detached" });
  check("a person can make an agent forget", true);

  const nb=page.locator(".notebook");
  await nb.getByLabel("Tarea",{exact:true}).fill("Plan the next visit");
  await nb.getByLabel("Fuentes").fill("The group has 12 members");
  await nb.getByText("Delegar al equipo local").click();
  await nb.getByText("Abrir en otro cuaderno").click();
  check("the notebook delegates with its sources and opens an editable result", (await nb.getByLabel("Documento editable").inputValue())==="The visit costs 408 euros." && JSON.stringify(sent).includes("The group has 12 members"));
  slow = true;
  await crew.locator("#crew-goal").fill("A long one");
  await start().click();
  await crew.getByRole("button", { name: "Stop" }).click();
  await crew.getByRole("article").getByText("Stopped", { exact: true }).waitFor();
  check("Stop ends the work without waiting for the model", true);

  await page.setViewportSize({ width: 375, height: 812 });
  check("it fits a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOTS) await crew.screenshot({ path: join(process.env.SHOTS, "crew-phone.png") });

  const api = (headers) => fetch(new URL("/api/team", url), { method: "POST", headers, body: '{"method":"info"}' });
  check("another program cannot read the memory without the address's secret", (await api({})).status === 401);
  const secret = new URLSearchParams(new URL(url).hash.slice(1)).get("board");
  check("the page is never given the key", !(await (await api({ Authorization: `Bearer ${secret}` })).text()).includes("CR3W") && sent.every((s) => s.key === "Bearer fabric-e2e-fake-key-CR3W"));
  spawnSync("git", ["init", "-q"], { cwd: project });
  check("git does not see the memory", !spawnSync("git", ["status", "--porcelain", "-uall"], { cwd: project, encoding: "utf8" }).stdout.includes("harness") && readFileSync(join(project, ".fabric/harness/.gitignore"), "utf8") === "*\n");
  check("no page errors", !errors.length, errors.join("; "));
} catch (error) {
  console.log(`ERROR ${error.message.split("\n")[0]}`);
  fail();
} finally {
  await browser?.close();
  app?.kill();
  model.close();
  model.closeAllConnections();
}
process.exit(finish());
