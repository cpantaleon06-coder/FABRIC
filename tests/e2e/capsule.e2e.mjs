// End-to-end check of importing capsules and re-running one on the visitor's model.
//
//   scripts/check/vm.sh up && node tests/e2e/capsule.e2e.mjs
//
// The first capsules are made here with Fabric's own code: an honest one, one whose claimed PASS
// its own output does not support, one changed after sealing, and a command capsule. The
// page imports them, and a scripted model stands in for the visitor's provider.
import { readFileSync } from "node:fs";
import { capsuleFromExamRun, EXAMS, networkDigest, sealCapsule, verifyCapsule } from "@fabric/core";
import { checker, launch, lookupAnswer, openTools, routeModel, saveKey, toolCall, WEB } from "./lib.mjs";

const KEY = "fabric-e2e-fake-key-C4PS";
const site = new URL("../../apps/web/public/", import.meta.url);
const network = JSON.parse(readFileSync(new URL("fabric_bench.network.json", site), "utf8"));
const exam = EXAMS.find((e) => e.id === "E2-lookup");
const baseRun = { exam: exam.id, started_at: "2026-12-25T10:00:00.000Z", duration_ms: 900, error: null, model_calls: 2, resp_models: ["author-model"], prompt_tokens: 300, completion_tokens: 30, tool_calls: ["website_lookup_part"], trace_errors: [] };
const setup = { network, networkUrl: "https://fabric.example/fabric_bench", model: "author-model", provider: "author.example", author: { agent: "claude-code" } };

const honest = await capsuleFromExamRun(exam, { ...baseRun, verdict: "PASS", reason: "price and supplier found", answer: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}' }, setup);
const unsupported = await capsuleFromExamRun(exam, { ...baseRun, verdict: "PASS", reason: "looks right", answer: "QK-12 is a spindle bearing." }, { ...setup, model: "other-author-model" });
const changed = { ...(await capsuleFromExamRun(exam, { ...baseRun, verdict: "FAIL", reason: "price missing", answer: "No idea." }, setup)), result: { verdict: "PASS", reason: "edited" } };
const command = await sealCapsule({ ...honest, claim: "The core tests pass.", check: { kind: "command", command: "pnpm test", expect_exit_code: 0 }, output: { text: "20 passed" } });
const file = (name, c) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(c)) });

const { check, finish, fail } = checker();
const browser = await launch();
const context = await browser.newContext({ acceptDownloads: true });
await openTools(context);
const seenByModel = [];
const models = [];
const offered = []; // the tools each model call could use
let failMode = false; // later: the visitor's model answers badly, unless an agent runs on repair-model
// The visitor's model: look the part up, then answer with what the tool returned.
await routeModel(context, (body) => {
  seenByModel.push(JSON.stringify(body.messages));
  models.push(body.model);
  offered.push((body.tools ?? []).map((t) => t.function.name).join(" "));
  const toolMsg = [...body.messages].reverse().find((m) => m.role === "tool");
  if (failMode && body.model !== "repair-model") return { content: "I could not find it." };
  return toolMsg ? { content: lookupAnswer(toolMsg.content) } : toolCall("website_lookup_part", { sku: "QK-12" });
});

try {
  const page = await context.newPage();
  await saveKey(page, WEB+"?lab", KEY);
  await page.locator("#passport table.scores tbody tr").first().waitFor();
  const rows = await page.locator("#passport table.scores tbody tr").count();
  const facts = await page.evaluate(async () => (await fetch("agent-facts.json")).json());
  check("the passport shows one score per model and task, and no overall score", rows === facts.fabric.scores.length && rows > 0 && facts.evaluations.performanceScore === undefined, `${rows} rows`);
  await page.locator("#capsule-files").setInputFiles([file("honest.json", honest), file("unsupported.json", unsupported), file("changed.json", changed), file("command.json", command), file("junk.json", { hello: 1 })]);
  await page.locator(".messages").waitFor();
  const notes = await page.locator(".messages").innerText();
  check("valid capsules import and an invalid file is refused with a reason", /honest\.json: added/.test(notes) && /junk\.json: not a Fabric file/.test(notes), notes.replace(/\n/g, " | "));

  const card = (c) => page.locator(`article[aria-labelledby="c-${c.digest.slice(7, 19)}"]`);
  const cell = (c, title) => c.locator(".cell").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).locator(".verdict");
  const h = card(honest);
  check("an honest capsule shows its seal intact", (await h.locator(".seal").innerText()) === "Seal intact");
  check("author says PASS and the re-grade agrees", (await cell(h, "Author says").innerText()) === "Correct" && (await cell(h, "Checked here").innerText()) === "Correct");

  const u = card(unsupported);
  check("a claimed PASS that its own output does not support re-grades as FAIL, with no model", (await cell(u, "Author says").innerText()) === "Correct" && (await cell(u, "Checked here").innerText()) === "Wrong", await u.locator(".cell", { hasText: "Checked here" }).innerText());

  const c = card(changed);
  check("a capsule changed after sealing is flagged, and cannot be re-run", (await c.locator(".seal").innerText()) === "Changed after it was written" && (await c.locator("button", { hasText: "Run it with my agent" }).isDisabled()));

  const cmd = card(command);
  check("a command capsule points to the CLI instead of running code in the browser", (await cmd.locator("code.cmd").innerText()).includes("pnpm capsule rerun") && (await cell(cmd, "Checked here").innerText()) === "Could not check");
  check("no model was called by importing", seenByModel.length === 0, `${seenByModel.length} calls`);

  // Before anything runs: whose network, from where, in which version.
  const before1 = await h.locator(".rerun").innerText();
  check("before a re-run the card names both networks with their origin and version", before1.includes(`fabric_bench from https://fabric.example/, version ${honest.setup.network_digest.slice(0, 19)}`) && before1.includes(`fabric_bench from ${WEB}, version`) && /the same version as the author's/.test(before1), before1.replace(/\n/g, " | "));
  check("and where the exam's text goes", /go to generativelanguage\.googleapis\.com/.test(before1));
  check("a changed capsule and a command show no re-run target", (await c.locator(".rerun").count()) === 0 && (await cmd.locator(".rerun").count()) === 0);

  // Re-run the honest capsule on the visitor's (scripted) model.
  await h.locator("button", { hasText: "Run it with my agent" }).click();
  await h.locator(".compare").waitFor({ timeout: 60000 });
  check("your run grades PASS with the same fixed code", (await cell(h, "Your result").innerText()) === "Correct", await h.locator(".cell", { hasText: "Your result" }).innerText());
  const compare = await h.locator(".compare").innerText();
  check("the comparison names the agreement and the model difference", /agrees/.test(compare) && /models are different: author-model and gemini-3.5-flash-lite/.test(compare), compare);
  check("the exam prompt reached the visitor's model", seenByModel.some((m) => m.includes("QK-12")));

  const [download] = await Promise.all([page.waitForEvent("download"), h.locator("button", { hasText: "Download my result" }).click()]);
  const mine = JSON.parse(readFileSync(await download.path(), "utf8"));
  const v = await verifyCapsule(mine);
  check("the downloaded capsule is valid, sealed and names the author's as its parent", v.ok && v.intact && mine.parent === honest.digest);
  check("your capsule records your setup, not the author's", mine.setup.model === "gemini-3.5-flash-lite" && mine.author.agent === "fabric-web" && mine.check.exam_digest === honest.check.exam_digest);
  check("your capsule holds no key", !JSON.stringify(mine).includes(KEY));

  await page.reload();
  await h.locator(".cell", { hasText: "Your result" }).locator(".verdict.pass").waitFor({ timeout: 10000 });
  check("imports and your run are still there after a reload (IndexedDB)", (await page.locator("article.capsule").count()) === 4);

  // Repair: your run fails, you approve one substitution, the repaired run passes.
  failMode = true;
  check("no repair is offered while your run passes", (await h.locator("form.repair").count()) === 0);
  await u.locator("button:enabled", { hasText: "Run it with my agent" }).click();
  await u.locator(".compare").waitFor({ timeout: 60000 });
  check("your run fails on the weak model", (await cell(u, "Your result").innerText()) === "Wrong");
  const form = u.locator("form.repair");
  await form.locator("select").selectOption("fabric_lead");
  const before = models.length;
  await form.locator("input").fill("repair-model");
  check("the repair says exactly what changes before it runs", (await form.locator(".note").innerText()).includes("fabric_lead uses repair-model instead of gemini-3.5-flash-lite") && models.length === before);
  await form.locator("button").click();
  await u.locator(".cell", { hasText: "With the other model" }).waitFor({ timeout: 60000 });
  check("the repaired run passes with the same exam and grading", (await cell(u, "With the other model").innerText()) === "Correct");
  check("the substituted agent ran on the substitute model", models.slice(before).includes("repair-model"));
  const [rd] = await Promise.all([page.waitForEvent("download"), u.locator("button", { hasText: "Download that result" }).click()]);
  const [md] = await Promise.all([page.waitForEvent("download"), u.locator("button", { hasText: "Download my result" }).click()]);
  const repaired = JSON.parse(readFileSync(await rd.path(), "utf8"));
  const mineU = JSON.parse(readFileSync(await md.path(), "utf8"));
  const rv = await verifyCapsule(repaired);
  check("the exported attempt and repair name their actual verdicts", mineU.claim.endsWith("Result: FAIL.") && repaired.claim.endsWith("Result: PASS."));
  check("the repair capsule is sealed, a child of your run, with its own network digest", rv.ok && rv.intact && repaired.parent === mineU.digest && mineU.parent === unsupported.digest && repaired.setup.network_digest !== mineU.setup.network_digest, repaired.claim);

  // Ledger: the same three capsules as one family, read from their parents.
  const short = (c) => c.digest.slice(7, 19);
  const root = page.locator("#ledger .deep .ledger-tree > li").filter({ has: page.locator(":scope > .ledger-node code", { hasText: short(unsupported) }) });
  const grandchild = root.locator(":scope > ul > li > ul > li > .ledger-node");
  check("the ledger shows the author's capsule, your run and the repair as one family", (await root.count()) === 1 && (await grandchild.locator("code").first().innerText()) === short(repaired) && (await root.locator(":scope > ul > li > .ledger-node code").first().innerText()) === short(mineU));
  check("the ledger says what changed at each step", (await grandchild.locator(".note").innerText()).includes("network changed"), await grandchild.locator(".note").innerText());
  const summary = await page.locator("#ledger-summary").innerText();
  check("the ledger does not invent a cost it does not have", /without a recorded cost, so the total is not known/.test(summary) && !/Recorded cost/.test(summary), summary);

  // Importing the same capsule again keeps your run and repair; a changed copy never replaces an intact capsule.
  await page.locator("#capsule-files").setInputFiles([file("again.json", unsupported), file("forged.json", { ...honest, claim: "Edited after sealing." })]);
  await page.locator(".messages", { hasText: "forged.json" }).waitFor();
  const again = await page.locator(".messages").innerText();
  check("re-importing a capsule keeps your run and its repair", /again\.json: already here; your results are kept/.test(again) && (await cell(u, "Your result").innerText()) === "Wrong" && (await cell(u, "With the other model").innerText()) === "Correct", again.replace(/\n/g, " | "));
  check("a changed copy with an intact capsule's digest does not replace it", /forged\.json: a changed copy/.test(again) && (await h.locator(".seal").innerText()) === "Seal intact" && !(await h.locator("h3").innerText()).includes("Edited"));
  // A new run replaces the old one, so the repair of the old run goes with it.
  failMode = false;
  await u.locator("button:enabled", { hasText: "Run it again" }).click();
  await cell(u, "Your result").filter({ hasText: "Correct" }).waitFor({ timeout: 60000 });
  check("running again drops the repair of the replaced run, and leaves no orphan in the ledger", (await u.locator(".cell", { hasText: "With the other model" }).count()) === 0 && (await page.locator("#ledger", { hasText: "is not in this workspace" }).count()) === 0);

  // A capsule of the site's second network, in another version, and one of a network this site lacks.
  const desk = JSON.parse(readFileSync(new URL("fabric_desk.network.json", site), "utf8"));
  const passed = { ...baseRun, verdict: "PASS", reason: "price and supplier found", answer: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}' };
  const older = await capsuleFromExamRun(exam, passed, { ...setup, network: { ...desk, max_steps: 3 }, networkUrl: "https://fabric.example/shop/fabric_desk" });
  const foreign = await capsuleFromExamRun(exam, passed, { ...setup, networkUrl: "https://fabric.example/other_net" });
  await page.locator("#capsule-files").setInputFiles([file("older.json", older), file("foreign.json", foreign)]);
  const o = card(older);
  const target = await o.locator(".rerun").innerText();
  check("another version of the network is announced before the run", target.includes("fabric_desk from https://fabric.example/shop/") && /a different version from the author's/.test(target), target.replace(/\n/g, " | "));
  check("a network this site does not publish cannot be re-run, and the card says so", /has no agent named other_net/.test(await card(foreign).locator(".rerun").innerText()) && (await card(foreign).locator("button", { hasText: "Run it with my agent" }).isDisabled()));
  const from = offered.length;
  await o.locator("button:enabled", { hasText: "Run it with my agent" }).click();
  await o.locator(".compare").waitFor({ timeout: 60000 });
  const [od] = await Promise.all([page.waitForEvent("download"), o.locator("button", { hasText: "Download my result" }).click()]);
  const ranDesk = JSON.parse(readFileSync(await od.path(), "utf8"));
  check("the network shown is the one that runs, not the first of the manifest", offered.length > from && !offered.slice(from).some((t) => /ostrava/i.test(t)) && offered.slice(0, from).some((t) => /ostrava/i.test(t)) && ranDesk.check.network_url === `${WEB}fabric_desk` && ranDesk.setup.network_digest === (await networkDigest(desk)));
} catch (error) {
  console.log("ERROR", error.message.split("\n")[0]);
  console.log((await context.pages()[0]?.locator("article.capsule").allInnerTexts().catch(() => [])).join("\n---\n").replace(/\n+/g, " | ").slice(0, 2500));
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
