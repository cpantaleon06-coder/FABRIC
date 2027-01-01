// End-to-end check of the agent team: three agents at once on a scripted model, one of them wrong,
// the review of its discrepancy, the saved session, and the report anyone can check.
//
//   scripts/check/vm.sh up && node tests/e2e/team.e2e.mjs
import { readFileSync } from "node:fs";
import { checker, launch, openTools, routeModel, saveKey, toolCall, WEB } from "./lib.mjs";

const KEY = "fabric-e2e-fake-key-T3AM";
const { check, finish, fail } = checker();
const browser = await launch();
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
await openTools(context);

const RIGHT = { Price: { unit_price_cents: 1873, total_cents: 22476 }, Part: { return_days: 30, opened_seal_returnable: false }, Look: { unit_price_cents: 1873, supplier: "Halvorsen Tooling", stock: 41 } };
let financeSays = { unit_price_cents: 1800, total_cents: 21600 };
let hold = null; // while set, the legal agent's model call never answers
let modelCalls = 0;
await routeModel(context, (body) => {
  modelCalls++;
  const task = body.messages[1].content.split(" ")[0];
  if (body.messages.at(-1).role === "user") return task === "Part" ? toolCall("website_search_docs", { query: "returns" }) : toolCall("website_lookup_part", { sku: "FX-209" });
  return { content: JSON.stringify(/finance agent/.test(body.messages[0].content) ? financeSays : RIGHT[task]) };
});
await context.route("https://generativelanguage.googleapis.com/**", (route) => (hold && /legal agent/.test(route.request().postData() ?? "") ? undefined : route.fallback()));

try {
  const page = await context.newPage();
  await saveKey(page, WEB+"?lab", KEY);
  const team = page.locator("#team");
  const node = (name) => team.locator(".graph button", { hasText: name });
  const status = team.locator("#team-status");
  const start = team.getByRole("button", { name: "Start the team" });

  await start.click();
  await status.getByText("Every fact is confirmed").waitFor({ timeout: 60000 });
  const answer = await team.locator("#team-answer").innerText();
  check("the team answers from confirmed facts, though one agent was wrong", /224\.76 euros/.test(answer) && /30 days/.test(answer) && !/18\.00/.test(answer), answer);
  check("the graph shows the wrong agent, the review and the resolved discrepancy", /Not confirmed/.test(await node("Price agent").innerText()) && /Did it again/.test(await node("Backup agent").innerText()) && /1 fixed/.test(await node("Any mistakes?").innerText()));
  await node("Fact check").click();
  const facts = await team.locator("#team-facts").innerText();
  check("the facts are shown in plain words, with what the shop's data says", /Price of one\s+18\.73 euros\s+18\.73 euros\s+Correct/.test(facts) && !/unit_price_cents/.test(facts), facts.replace(/\s+/g, " "));
  await node("Any mistakes?").click();
  const detail = await team.locator("#team-detail").innerText();
  check("a click on a step shows what was said and what the shop's record says", /unit_price_cents is 1800, the site's record says 1873/.test(detail), detail.split("\n").at(-1));
  await node("Fabric").click();
  check("the shared budget counts exactly the model calls made", (await team.locator("#team-detail").innerText()).includes(`Used or lost: ${modelCalls} of 24`), `${modelCalls} calls`);
  check("Run and verify lists the team's runs without a reload", (await page.locator("#history tbody tr").count()) === 4);

  await node("Final report").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), team.getByRole("button", { name: "Download the report" }).click()]);
  const text = readFileSync(await dl.path(), "utf8");
  const give = async (name, content) => {
    await team.locator("#team-file").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(content) });
    await team.locator("#team-check", { hasText: name }).waitFor();
    return team.locator("#team-check").innerText();
  };
  const good = await give("report.json", text);
  check("the report holds no key and is consistent, signed by this workspace", !text.includes(KEY) && /Consistent/.test(good) && /which you trust/.test(good));
  check("an edited report is caught", /Problems found/.test(await give("edited.json", text.replaceAll("22476", "21600"))));
  check("a file that is not a report is refused", /not a complete/.test(await give("junk.json", "{}")));

  // The page closes in the middle: only the lost agent runs again, and the budget remembers it.
  financeSays = RIGHT.Price;
  await team.getByRole("button", { name: "Start again" }).click();
  hold = true;
  modelCalls = 0;
  await start.click();
  await node("Price agent").getByText("Confirmed").waitFor({ timeout: 30000 });
  await node("Stock agent").getByText("Confirmed").waitFor({ timeout: 30000 });
  await page.reload();
  hold = null;
  await status.getByText("Not finished. Resume").waitFor({ timeout: 30000 });
  check("a reload in the middle keeps the finished agents and marks the lost one", /Confirmed/.test(await node("Price agent").innerText()) && /Stopped/.test(await node("Returns agent").innerText()));
  const before = modelCalls;
  await team.getByRole("button", { name: "Resume the team" }).click();
  await status.getByText("Every fact is confirmed").waitFor({ timeout: 60000 });
  await node("Fabric").click();
  const after = await team.locator("#team-detail").innerText();
  check("resuming runs only the lost task, and the lost attempt counts all it was granted", modelCalls - before === 2 && /not known of 8/.test(after) && /Used or lost: 14 of 24/.test(after), `${modelCalls - before} calls to finish`);

  // Another tab cannot run the same team at the same time.
  await team.getByRole("button", { name: "Start again" }).click();
  hold = true;
  await start.click();
  await status.getByText("The team is working").waitFor();
  await node("Stock agent").getByText("Confirmed").waitFor({ timeout: 30000 });
  const other = await context.newPage();
  await other.goto(WEB+"?lab");
  await other.locator("#team").getByRole("button", { name: "Resume the team" }).click({ timeout: 30000 });
  check("a second tab cannot run the same session", /running in another tab/.test(await other.locator("#team [role=alert]").innerText()));
  await other.close();
  await team.getByRole("button", { name: "Stop the team" }).click();
  await status.getByText("Not finished. Resume").waitFor({ timeout: 30000 });
  hold = null;
  check("the visitor can stop the team, and what was finished stays", /Confirmed/.test(await node("Stock agent").innerText()) && /Stopped/.test(await node("Returns agent").innerText()));

  // A wrong agent and a wrong reviewer: a person decides.
  RIGHT.Look = { ...RIGHT.Look, stock: 400 };
  await team.getByRole("button", { name: "Start again" }).click();
  await start.click();
  await status.getByText("Something is still open").waitFor({ timeout: 60000 });
  check("what the reviewer cannot settle is left to a person, with no answer shown", /Your decision/.test(await node(/^You/).innerText()) && (await team.locator("#team-answer").count()) === 0);
  RIGHT.Look = { ...RIGHT.Look, stock: 41 };
  await node("Stock agent").click();
  await team.locator("#team-assign").selectOption("kestrel_research");
  await team.getByRole("button", { name: "Do it again" }).click();
  await status.getByText("Every fact is confirmed").waitFor({ timeout: 60000 });
  check("the person's reassignment closes it", /Reassigned by you/.test(await team.locator("#team-detail").innerText()));

  await page.setViewportSize({ width: 375, height: 812 });
  check("on a phone only the graph scrolls sideways, not the page", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector(".graph").parentElement.scrollWidth > innerWidth));
  if (process.env.SHOTS) {
    await team.screenshot({ path: `${process.env.SHOTS}/phone.png` });
    await page.setViewportSize({ width: 1280, height: 900 });
    await team.screenshot({ path: `${process.env.SHOTS}/desktop.png` });
  }
} catch (error) {
  console.log("ERROR", error.message.split("\n")[0]);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
