// The first screen of fabric open: one question, the Python harness, its memory and the history, with a scripted model on this computer.
// Give the installed program with FABRIC_CLI; without it, this repository's own code runs.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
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
  sent.push({ name, data, model: JSON.parse(body).model, key: req.headers.authorization });
  if (slow) await new Promise((r) => setTimeout(r, 8000));
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ model: "scripted", choices: [{ message: { content: JSON.stringify(reply(name, data)) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
});
await new Promise((r) => model.listen(0, "127.0.0.1", r));
writeFileSync(join(project, ".env"), `FABRIC_MODEL_URL=http://127.0.0.1:${model.address().port}/v1\nFABRIC_MODEL=scripted\nFABRIC_MODEL_KEY=fabric-e2e-fake-key-CR3W\n`);
const { FABRIC_MODEL, FABRIC_MODEL_KEY, FABRIC_MODEL_URL, ...env } = process.env;
const { check, finish, fail } = checker();

spawnSync(cli[0], [...cli.slice(1), "task", "add", "Write the price", "--agent", "buyer", "--", "node", "check.mjs"], { cwd: project, encoding: "utf8" });
let app, browser;
const open = async (team = true) => {
  app = spawn(cli[0], [...cli.slice(1), "open", "--port", "4198", "--no-browser"], { cwd: project, env, stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise((resolve, reject) => { app.stdout.on("data", (d) => resolve(/Open (\S+)/.exec(String(d))[1])); app.on("exit", () => reject(new Error("fabric open stopped"))); });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url.replace("?studio","?advanced"));
  const crew = page.locator("#crew");
  if (!team) return { page };
  await crew.locator("#crew-goal").waitFor();
  await crew.getByText("Your team and its memory").click();
  return { page, url, crew, card: (name) => crew.getByRole("group", { name, exact: true }) };
};
const errors = [];
try {
  browser = await launch();
  let { page, url, crew, card } = await open();
  check("a project with its own model never uses the free one", !(await (await fetch(new URL("/agent-manifest.json", url))).json()).llm_router.publisher_funded);
  const start = () => crew.getByRole("button", { name: "Get an answer" });

  check("there is one place to ask, and it is open", await page.getByLabel("What do you need?").filter({ visible: true }).count() === 1);
  await crew.locator("#crew-goal").fill("Plan the student visit");
  await crew.getByLabel("Your notes or a document").fill("The bus costs 300 euros.");
  await page.reload();
  await crew.getByText("Your team and its memory").click();
  check("what was written and not sent survives a reload", await crew.locator("#crew-goal").inputValue() === "Plan the student visit" && await crew.getByLabel("Your notes or a document").inputValue() === "The bus costs 300 euros.");
  let asked = "";
  page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
  await start().click();
  check("the page names where the goal goes, and saying no sends nothing", asked.includes("http://127.0.0.1:") && !sent.length);

  page.on("dialog", (d) => d.accept());
  await start().click();
  await crew.locator("#crew-answer").waitFor();
  check("the lead shares the goal and answers with the results", await crew.locator("#crew-answer").textContent() === "The visit costs 408 euros." && sent.map((s) => s.name).sort().join() === "Analyst,Critic,Lead,Lead");
  check("every agent reads the document", sent.every((s) => s.data.document === "The bus costs 300 euros."));
  await crew.getByText("Who did what").click();
  check("what the rules refuse is shown", await crew.getByText('There is no agent "Nobody".').isVisible());
  check("the page checked the record that Python wrote", await crew.getByRole("alert").count() === 0);
  for (const d of await crew.locator("#crew-steps details").all()) await d.locator("summary").click();
  check("each step says what it gave the team's memory", await crew.getByText("The team will remember: The buyer is Marta").isVisible());
  check("an answer cannot run code, and the page says nobody checked it", await crew.getByText("Nobody has checked this answer.").isVisible() && await page.evaluate(() => window.hacked === undefined));

  const shared = () => crew.locator("#crew-shared li").filter({ hasText: "The buyer is Marta" });
  await shared().getByText('From Critic, in "Plan the student visit".').waitFor();
  check("a fact is for the whole team and says who learned it and where; past work is of one agent", await card("Critic").getByText("Past work (1)").isVisible() && await card("Analyst").getByText("Past work (1)").isVisible() && await card("Writer").getByText("Empty.").isVisible());
  check("a password is not remembered", await crew.locator("#crew-more").getByText("hunter2").count() === 0);

  const history = page.locator("#history");
  await page.locator("summary").filter({ hasText: "What your team, the coding agents and you did" }).click();
  await history.getByText(/Earlier steps/).click();
  await history.getByText('Asked the team "Plan the student visit"').waitFor();
  const log = await history.innerText();
  check("one history has the team's work and the board's task", ["Lead · Gave work to Analyst", "Critic · Told the team to remember: The buyer is Marta", "Fabric · Did not accept a step of Lead", "You · Allowed contact with http://127.0.0.1", "buyer · Added the task \"Write the price\"", "4 model calls"].every((t) => log.includes(t)), log);

  sent.length = 0;
  await card("Critic").getByLabel("AI model").fill("scripted-2");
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
  check("after closing Fabric each agent has its own memory again", of("Critic").your_notes.length === 0 && of("Critic").your_past_work_not_checked[0].includes("risks of the student visit") && of("Lead").your_notes.join() === "Answer in one line");
  check("every agent gets what the team knows, and no agent gets another one's past work", sent.every((s) => JSON.stringify(s.data.team_notes_not_checked) === '[{"from":"Critic","note":"The buyer is Marta"}]') && !JSON.stringify(of("Analyst")).includes("risks"));
  check("an agent can use another model", sent.every((s) => s.model === (s.name === "Critic" ? "scripted-2" : "scripted")));
  await shared().getByRole("button", { name: "Forget: The buyer is Marta" }).click();
  await shared().waitFor({ state: "detached" });
  check("a person can make an agent forget", true);

  await crew.getByRole("button", { name: "Change and ask again" }).click();
  check("a question can be changed and asked again", await crew.locator("#crew-goal").inputValue() === "Plan another visit");
  await crew.getByText("More options").click();
  await crew.getByLabel("Exact words that the answer must have").fill("408 euros\nbus");
  await crew.getByLabel("Show me the parts before the final answer").check();
  sent.length = 0;
  await start().click();
  await crew.getByText("The parts are ready.").waitFor();
  await page.waitForTimeout(1500); // the page reads the job again: the parts stay open
  check("it stops before the final answer and shows the parts", sent.length === 3 && await crew.locator("#crew-steps").getByText("Critic: <img src=x").isVisible());
  await crew.getByRole("button", { name: "Write the answer" }).click();
  await crew.getByText("Missing: bus.").waitFor();
  check("the page says which exact words the answer lacks, after the lead was asked again", sent.some((s) => s.name === "Lead" && /bus/.test(s.data.refused?.at(-1))));

  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "crew-full.png"), fullPage: true });
  await page.getByText("Volver al cuaderno").click();
  const nb=page.locator(".notebook");
  await nb.getByLabel("Tarea",{exact:true}).fill("Plan the next visit");
  await nb.getByLabel("Fuentes").fill("The group has 12 members");
  await nb.getByText("Delegar al equipo local").click();
  await nb.getByText(/Finalizado · Plan the next visit/).waitFor();
  await nb.getByText("Abrir en otro cuaderno").click();
  check("the notebook delegates with its sources and opens an editable result", (await nb.getByLabel("Documento editable").inputValue())==="The visit costs 408 euros." && JSON.stringify(sent).includes("The group has 12 members"));
  await page.getByText("Vista avanzada").click();
  slow = true;
  await crew.locator("#crew-goal").fill("A long one");
  await start().click();
  await crew.getByRole("button", { name: "Stop" }).click();
  await crew.getByRole("article").getByRole("heading", { name: "Stopped" }).waitFor();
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

  await page.close();
  app.kill();
  env.PATH = mkdtempSync(join(tmpdir(), "fabric-no-python-"));
  symlinkSync(process.execPath, join(env.PATH, "node")); // the installed command looks for it
  const { page: plain } = await open(false);
  await plain.getByRole("alert").getByText("needs Python 3.10 or newer").waitFor();
  check("without Python the question goes to the three agents of the page", await plain.getByRole("heading", { level: 1, name: "Give your team a task" }).isVisible() && await plain.getByRole("button", { name: "Get an answer" }).filter({ visible: true }).count() === 1);
} catch (error) {
  console.log(`ERROR ${error.stack.slice(0,1400)}`);
  fail();
} finally {
  await browser?.close();
  app?.kill();
  model.close();
  model.closeAllConnections();
}
process.exit(finish());
