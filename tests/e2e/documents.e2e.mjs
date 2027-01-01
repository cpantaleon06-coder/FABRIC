// Check documents in a real browser, with a scripted model: quotes, differences, approvals, the record, cost and the file.
//
//   scripts/check/vm.sh up && node tests/e2e/documents.e2e.mjs
import { readFile } from "node:fs/promises";
import { checker, launch, openTools, routeModel, saveKey, WEB } from "./lib.mjs";

const { check, finish, fail } = checker();
const browser = await launch();
const KEY = "fabric-e2e-fake-key-D0CS";
const quote = (n) => `The coolant filter must be replaced every ${n} operating hours.`;
const cited = (document, n) => ({ fact: "Filter interval", value: `${n} operating hours`, document, quote: quote(n) });
let reply = { answer: "The manual says 640 hours and the bulletin 500.", findings: [cited("D1", 640), cited("D2", 500)] };
const sent = [];
const visit = async () => {
  const context = await browser.newContext({ acceptDownloads: true });
  await openTools(context);
  await routeModel(context, (body) => { sent.push(body.messages.at(-1).content); return { content: typeof reply === "string" ? reply : JSON.stringify(reply) }; });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const said = [];
  let answer = true;
  page.on("pageerror", (e) => { check("no error in the page", false, e.message); });
  page.on("dialog", (d) => { said.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  await saveKey(page, WEB + "?advanced", KEY);
  const tool = page.locator("#documents");
  const go = tool.getByRole("button", { name: "Check my documents" });
  return { context, page, tool, go, said, no: () => { answer = false; }, yes: () => { answer = true; }, review: tool.locator("#review") };
};
const saveFile = async (v) => { const [f] = await Promise.all([v.page.waitForEvent("download"), v.review.getByRole("button", { name: "Save the evidence" }).click()]); return readFile(await f.path(), "utf8"); };
const open = (v, text) => v.tool.locator("#review-file").setInputFiles({ name: "check.json", mimeType: "application/json", buffer: Buffer.from(text) });

try {
  const v = await visit();
  await v.tool.getByRole("button", { name: "Try an example" }).click();
  v.no();
  await v.go.click();
  await v.review.getByText("You said no, so nothing was sent.").waitFor();
  check("saying no sends nothing, and the question names the documents and where they go", sent.length === 0 && /pump-manual.txt, service-bulletin.txt/.test(v.said[0]) && /googleapis/.test(v.said[0]), v.said[0]);

  v.yes();
  await v.go.click();
  await v.review.getByRole("heading", { name: "Your documents do not agree" }).waitFor();
  check("a difference between documents gives no verdict and waits for a person", /Needs a look/.test(await v.review.innerText()) && /Waiting for a person/.test(await v.review.innerText()) && await v.review.getByRole("button", { name: "Approve" }).isDisabled());
  await v.review.locator("#citations").getByRole("button", { name: /service-bulletin.txt, line 3/ }).click();
  check("a quote opens at its place in the original", (await v.review.locator("#original mark").innerText()) === quote(500) && /Use only original filters/.test(await v.review.locator("#original pre").innerText()));

  await v.review.getByRole("button", { name: "Use service-bulletin.txt, line 3" }).click();
  await v.review.getByLabel("Why (optional)").fill("The bulletin is newer");
  await v.review.getByRole("button", { name: "Approve" }).click();
  await v.review.getByText("Approved by a person", { exact: true }).waitFor();
  check("an approval is shown next to the result and does not change it", /Needs a look/.test(await v.review.innerText()) && /Chosen/.test(await v.review.innerText()));
  check("it says what was used", /1 model call, 15 tokens, cost not known/.test(await v.review.innerText()));
  await v.page.locator("#activity").getByText(/Approved the check .*The bulletin is newer/).waitFor();
  const log = await v.page.locator("#activity").innerText();
  check("History has the refusal, the permission, the choice and the total", /Did not allow contact/.test(log) && /Allowed contact/.test(log) && /Chose between two documents/.test(log) && /1 model call .*15 tokens/.test(log), log.slice(0, 300));

  await v.page.reload();
  await v.tool.locator("#review-pick").selectOption({ index: 1 });
  await v.review.getByText("Approved by a person", { exact: true }).waitFor();
  check("a reload keeps the check and its decisions", true);
  const file = await saveFile(v);
  check("the file has the documents and no key", file.includes(quote(640)) && !file.includes(KEY));

  // Another person, on another browser.
  const w = await visit();
  await open(w, file.replace("The bulletin is newer", "The bulletin is older"));
  await w.tool.getByText(/was not opened/).waitFor();
  check("a changed file is refused", (await w.review.count()) === 0);
  await open(w, file);
  await w.review.getByText("Its author: approved by a person").waitFor();
  check("another browser works the same result out with no model call, and cannot decide for its author", sent.length === 1 && /Needs a look/.test(await w.review.innerText()) && (await w.review.getByRole("button", { name: "Approve" }).count()) === 0);
  reply = { answer: "Every 900 hours.", findings: [cited("D1", 900)] };
  await w.review.getByRole("button", { name: "Ask again on my agent" }).click();
  await w.go.click();
  await w.review.getByText("The other agent said").waitFor();
  const again = await w.review.innerText();
  check("the same question on my agent: an invented quote fails, next to what the other agent said", /Quote problem/.test(again) && /this quote is not in pump-manual.txt/.test(again) && /The manual says 640 hours/.test(again));
  check("the difference is found though this agent left it out", /Nearly the same sentence/.test(again));

  // The rules a person can turn off, and text that must stay text.
  for (const box of await w.tool.locator("fieldset input").all()) { await box.uncheck(); }
  await w.page.waitForFunction(() => !document.querySelector("#documents fieldset input:checked"));
  await w.page.waitForTimeout(300); // the last choice is being saved
  await w.page.reload();
  await w.tool.locator("fieldset").waitFor();
  check("the choice of approvals is kept", await w.page.waitForFunction(() => !document.querySelector("#documents fieldset input:checked"), null, { timeout: 5000 }).then(() => true, () => false));
  await w.tool.locator("#document-files").setInputFiles([
    { name: "<img src=x onerror=alert(1)>.txt", mimeType: "text/plain", buffer: Buffer.from("<script>window.hit=1</script> The lamp lasts 9000 hours.") },
    { name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe, 0x00]) },
  ]);
  await w.tool.getByText(/scan.pdf was not added: it is not a text file/).waitFor();
  await w.tool.getByLabel("Your question").fill("How long does the lamp last?");
  reply = { answer: "<img src=x onerror=window.hit=true> 9000 hours.", findings: [{ fact: "Life", value: "9000 hours", document: "D1", quote: "The lamp lasts 9000 hours." }] };
  const asked = w.said.length;
  await w.go.click();
  await w.review.getByText("Quotes found").waitFor();
  check("with the approvals off nothing is asked, and a document cannot run code", w.said.length === asked && /No approval asked for/.test(await w.review.innerText()) && (await w.page.evaluate(() => window.hit)) === undefined);
  await w.page.setViewportSize({ width: 390, height: 800 });
  check("it fits a phone", await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // The backup.
  const [b] = await Promise.all([w.page.waitForEvent("download"), w.page.getByRole("button", { name: "Save a backup" }).or(w.page.getByText("Save a copy, or add another workspace")).first().click().then(() => w.page.getByRole("button", { name: "Save a backup" }).click())]);
  const backup = JSON.parse(await readFile(await b.path(), "utf8"));
  backup.reviews[0].review.assessment.answer = "Forever.";
  await w.page.locator("#workspace-file").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await w.page.locator("#workspace-imported button").click();
  await w.page.waitForLoadState("load");
  await w.tool.locator("#review-pick").waitFor();
  check("a backup brings the checks back, leaves out a changed one, and asks before everything again", backup.reviews.length === 3 && (await w.tool.locator("#review-pick option").count()) === 3 && (await w.tool.locator("fieldset input:checked").count()) === 3);
} catch (error) {
  console.log(`ERROR ${error.message.split("\n").slice(0, 4).join(" | ")}`);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
