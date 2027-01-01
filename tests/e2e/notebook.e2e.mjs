// A person's path: the start page, then the installed notebook with stand-ins for Claude Code and Codex, a second
// person on the same folder, and another project. No real model or account is used.
// Give the installed program with FABRIC_CLI; without it, this repository's own code runs.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checker, launch, person } from "./lib.mjs";

const cli = process.env.FABRIC_CLI ? [process.env.FABRIC_CLI] : [process.execPath, fileURLToPath(new URL("../../packages/cli/src/cli.ts", import.meta.url))];
const DOCUMENT = "# Plan\\nAna: “confirm before 20 March” (meeting.md)\\nCost: “300 euros, all included” (meeting.md)";
const { home, env } = person({
  claude: `console.log(JSON.stringify({ result: /Deliver the document|Entrega el documento/.test(text) ? (text.includes("codex found") && text.includes("confirm before 20 March") ? "${DOCUMENT}" : "missing input") : "claude proposes" }));`,
  codex: `fs.writeFileSync(a[a.indexOf("-o") + 1], "codex found a risk");`,
});
const project = join(home, "visit"), second = join(home, "budget");
for (const d of [project, second]) mkdirSync(d);
writeFileSync(join(project, "meeting.md"), "Ana books the bus. We must confirm before 20 March.\n");
writeFileSync(join(second, "costs.csv"), "bus,300\n");

const apps = [], errors = [];
const start = async (port, name) => {
  const app = spawn(cli[0], [...cli.slice(1), "open", project, "--port", port, "--no-browser"], { env: { ...env, XDG_CONFIG_HOME: join(home, name) }, stdio: ["ignore", "pipe", "inherit"] });
  apps.push(app);
  return new Promise((resolve, reject) => { app.stdout.on("data", (d) => resolve(/Open (\S+)/.exec(String(d))[1])); app.on("exit", () => reject(new Error("fabric open stopped"))); });
};
const { check, finish, fail } = checker();
let browser;
try {
  const [ana, luis] = await Promise.all([start("4196", "ana"), start("4197", "luis")]);
  browser = await launch();
  const outside = [];
  const visit = async (url, options) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
    await context.route((u) => u.hostname !== "127.0.0.1", (r) => { outside.push(r.request().url()); return r.abort(); });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    return page;
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

  // The start page
  const site = new URL(ana).origin + "/";
  const start1 = await visit(site, { locale: "es-MX" });
  await start1.getByRole("heading", { level: 1, name: "Tus agentes de IA, trabajando en un mismo documento" }).waitFor();
  await start1.getByRole("button", { name: "Aceptar" }).click();
  await start1.reload();
  await start1.getByRole("heading", { level: 1 }).waitFor();
  check("the start page speaks Spanish, and its notice is accepted once", await start1.getByRole("button", { name: "Aceptar" }).count() === 0);
  check("it has the installer, guides, questions and terms", (await start1.getByRole("heading", { level: 2 }).allInnerTexts()).filter((h) => ["Dos formas de usarlo", "Instalar Fabric", "Guías", "Preguntas", "Términos y privacidad"].includes(h)).length === 5);
  await start1.setViewportSize({ width: 375, height: 812 });
  check("it fits a phone", await fits(start1));
  if (process.env.SHOTS) await start1.screenshot({ path: join(process.env.SHOTS, "start-phone.png"), fullPage: true });
  await start1.getByRole("link", { name: "Usar en la web" }).click();
  await start1.getByRole("heading", { name: "¿Qué necesitas?" }).waitFor();
  check("the web notebook is personal: no folders and no sharing, and it offers the installer", await start1.getByText("Trabajar juntos").count() === 0 && await start1.getByText("Desde esta computadora").count() === 0 && await start1.getByRole("link", { name: "Instalar Fabric" }).isVisible());
  const english = await visit(site, { locale: "en-US" });
  await english.getByRole("heading", { level: 1, name: "Your AI agents, working on one document" }).waitFor();
  check("anybody else reads it in English", await english.evaluate(() => document.documentElement.lang) === "en");
  if (process.env.SHOTS) await english.screenshot({ path: join(process.env.SHOTS, "start.png"), fullPage: true });

  // The installed notebook
  const a = await visit(ana, { locale: "en-US" });
  const seat = (page, name) => page.getByRole("combobox", { name });
  await seat(a, "Writes the document").waitFor();
  check("the agents are connected without a click: one writes, the other reviews", await seat(a, "Reads and proposes").inputValue() === "agent:claude-code" && await seat(a, "Looks for errors").inputValue() === "agent:codex" && await seat(a, "Writes the document").inputValue() === "agent:claude-code");
  await a.getByText("From this computer").click();
  await a.getByRole("button", { name: "Add meeting.md" }).click();
  await a.locator(".source summary", { hasText: "meeting.md" }).waitFor();
  await a.getByLabel("Task", { exact: true }).fill("Plan the visit");
  check("it says who gets the text", await a.getByText("Your task and sources go to: Claude Code, Codex.").isVisible());
  await a.getByRole("button", { name: "Create document" }).click();
  const doc = (page) => page.getByLabel("Editable document");
  await doc(a).waitFor();
  check("three agents make one document, each with what it needs", (await doc(a).inputValue()).startsWith("# Plan"), (await doc(a).inputValue()).slice(0, 80));
  check("fixed code finds the quotation that is not in the sources", await a.getByText("1 of 2 quotations are in your sources").isVisible() && await a.getByText("Not in your sources: 300 euros, all included").isVisible());
  if (process.env.SHOTS) await a.screenshot({ path: join(process.env.SHOTS, "notebook.png"), fullPage: true });

  // Two people, one folder
  await a.getByLabel("Your name").fill("Ana");
  await a.getByRole("button", { name: "Share with my team" }).click();
  await a.getByText("Shared in this folder").waitFor();
  const b = await visit(luis, { locale: "en-US" });
  await b.getByRole("button", { name: /Plan the visit\s*Ana/ }).click();
  await doc(b).waitFor();
  await b.evaluate(() => localStorage.setItem("fabric-name", "Luis"));
  await doc(b).fill("# Plan by Luis");
  await a.waitForFunction(() => document.querySelector("textarea.result")?.value === "# Plan by Luis");
  check("what one person changes appears on the other's screen", true);
  // Both change it before either sees the other's.
  await Promise.all([doc(a).fill("Ana's version"), doc(b).fill("Luis's version")]);
  const both = async () => (await Promise.all([a, b].map((p) => p.locator(".recent").first().getByRole("button").allInnerTexts())));
  for (let i = 0; i < 40 && !(await both()).some((l) => l.some((t) => /my copy/.test(t))); i++) await a.waitForTimeout(250);
  await a.waitForTimeout(3500);
  const lists = await both(), values = await Promise.all([a, b].map((p) => doc(p).inputValue()));
  check("two changes at once keep both versions", lists.flat().filter((t) => /my copy/.test(t)).length === 1 && new Set(values).size === 2, `${JSON.stringify(lists)} ${JSON.stringify(values)}`);

  // Another project, without leaving the page
  await a.getByRole("button", { name: "New notebook" }).click();
  await a.getByText("From this computer").click();
  await a.getByRole("button", { name: /Up$/ }).click();
  await a.getByRole("button", { name: "budget/" }).click();
  await a.getByRole("button", { name: "Add costs.csv" }).click();
  await a.locator(".source summary", { hasText: "costs.csv" }).waitFor();
  check("a file of another project becomes a source", true);
  await a.getByRole("button", { name: "Work in this folder" }).click();
  await a.locator(".mast span", { hasText: "budget" }).waitFor();
  await a.getByText("From this computer").click();
  check("the page moves to the other project and remembers the first", await a.getByRole("button", { name: "visit/" }).first().isVisible());
  await a.setViewportSize({ width: 375, height: 812 });
  check("the notebook fits a phone", await fits(a));
  check("nothing was sent outside this computer, and no page errors", !outside.length && !errors.length, [...new Set(outside), ...errors].join("; "));
} catch (error) {
  console.log(`ERROR ${error.stack.slice(0, 900)}`);
  if (process.env.SHOTS) for (const [i, c] of (browser?.contexts() ?? []).entries()) await c.pages()[0]?.screenshot({ path: join(process.env.SHOTS, `error-${i}.png`) }).catch(() => {});
  fail();
} finally {
  await browser?.close();
  for (const app of apps) app.kill();
}
process.exit(finish());
