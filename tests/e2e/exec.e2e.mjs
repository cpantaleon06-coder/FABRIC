// End-to-end check of the Run and verify workbench: runtime explorer, artifact inspection,
// one run on a scripted model, the verification stages, and receipt checks.
//
//   scripts/check/vm.sh up && node tests/e2e/exec.e2e.mjs
import { readFileSync } from "node:fs";
import { checker, launch, lookupAnswer, openTools, routeModel, saveKey, toolCall, WEB } from "./lib.mjs";

const KEY = "fabric-e2e-fake-key-EX3C";
const { check, finish, fail } = checker();
const browser = await launch();
const context = await browser.newContext({ acceptDownloads: true });
await openTools(context);
await routeModel(context, (body) => {
  const tool = [...body.messages].reverse().find((m) => m.role === "tool");
  return tool ? { content: lookupAnswer(tool.content) } : toolCall("website_lookup_part", { sku: "QK-12" });
});

try {
  const page = await context.newPage();
  await saveKey(page, WEB+"?lab", KEY);
  const wb = page.locator("#workbench");
  await wb.getByText("Healthy: runtime files reachable").waitFor({ timeout: 10000 });
  const rtRow = await wb.locator("table.scores tbody tr").first().innerText();
  check("the runtime explorer lists the official runtime with its real limits", /oaw-browser/.test(rtRow) && /cancellation: no/.test(rtRow) && /resume: no/.test(rtRow), rtRow.replace(/\s+/g, " "));

  await wb.getByRole("button", { name: "Inspect", exact: true }).click();
  await page.locator("#artifact").waitFor();
  const art = await page.locator("#artifact").innerText();
  check("the inspector shows version, hashes and partners", /fabric_bench/.test(art) && /sha256:[0-9a-f]{64}/.test(art) && /localhost:4174\/ostrava_belts/.test(art));
  const report = await page.locator("#compat-report").innerText();
  check("the compatibility report names the partner restriction", /COMPATIBLE_WITH_RESTRICTIONS/.test(report) && /Restricted: http\.origin/.test(report), report.split("\n")[1]);

  await wb.getByRole("button", { name: "Run the test" }).click();
  await page.locator("#verification-status").waitFor({ timeout: 60000 });
  const status = await page.locator("#verification-status").innerText();
  check("fixed code verifies the answer, and the page does not call it independently verified", status === "DETERMINISTICALLY_VERIFIED", status);
  const monitor = await page.locator("#monitor").innerText();
  check("the monitor shows the execution id and a completed state", /Status: COMPLETED/.test(monitor) && /[0-9a-f-]{36}/.test(monitor));
  check("the monitor does not list a stage that did not run as done", /Not done: independent check, your review\./.test(monitor), monitor.split("\n").find((l) => l.startsWith("Done")));
  const claim = await page.locator("#claims tbody tr").first().innerText();
  check("the claim is labelled PARTIALLY VERIFIED, with no independent check", /PARTIALLY VERIFIED/.test(claim) && /not available/.test(claim), claim.replace(/\s+/g, " "));
  const stages = await page.locator("#stages").innerText();
  check("each stage is shown on its own, with independent and human not run", /independent[\s\S]*Not run/i.test(stages) && /human[\s\S]*Not run/i.test(stages));

  const [dl] = await Promise.all([page.waitForEvent("download"), wb.getByRole("button", { name: "Download receipt" }).click()]);
  const receiptText = readFileSync(await dl.path(), "utf8");
  check("the receipt holds no key", !receiptText.includes(KEY));
  await page.locator("#receipt-file").setInputFiles({ name: "receipt.json", mimeType: "application/json", buffer: Buffer.from(receiptText) });
  await page.locator("#receipt-check").waitFor();
  const ok = await page.locator("#receipt-check").innerText();
  check("a downloaded receipt checks as consistent, with the note that this is not truth", /Consistent/.test(ok) && /does not show that the result is true/.test(ok));
  check("the receipt is signed by this workspace's key, and the check says the signer is trusted here", /^sha256:/.test(JSON.parse(receiptText).signature?.key_id ?? "") && /Signed by a key you trust/.test(ok), ok.replace(/\n/g, " | "));
  const tampered = JSON.parse(receiptText);
  tampered.result.payload.text = "QK-12 costs 1 euro.";
  await page.locator("#receipt-file").setInputFiles({ name: "tampered.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(tampered)) });
  await page.locator("#receipt-check", { hasText: "tampered.json" }).waitFor();
  const bad = await page.locator("#receipt-check").innerText();
  check("an edited receipt is caught", /Problems found/.test(bad) && /payload does not match/.test(bad) && !/a key you trust/.test(bad));

  await page.locator("#exam-pick").selectOption({ index: 0 }); // picking another exam must not change what the review re-checks
  await wb.locator("form.repair input").fill("checked against the shop page");
  await wb.getByRole("button", { name: "Save my answer" }).click();
  await page.locator("#verification-status", { hasText: "HUMAN_APPROVED" }).waitFor();
  const after = await page.locator("#workbench").innerText();
  check("a human approval is recorded apart from the technical status", /HUMAN_APPROVED \(technical: DETERMINISTICALLY_VERIFIED\)/.test(after));

  // A second, independent engine: the matrix says which runtime can run which network, then fabric-direct runs fabric_desk.
  const matrix = await page.locator("#compat-matrix").innerText();
  check("the matrix refuses the partner network on Fabric's own engine and accepts the network without it", /fabric_bench\tCOMPATIBLE_WITH_RESTRICTIONS\tINCOMPATIBLE: needs http\.origin/.test(matrix) && /fabric_desk\tCOMPATIBLE_WITH_RESTRICTIONS\tCOMPATIBLE_WITH_RESTRICTIONS/.test(matrix), matrix.replace(/\n/g, " | "));
  await page.locator("#network-pick").selectOption("fabric_desk");
  await page.locator("#runtime-pick").selectOption("fabric-direct");
  await page.locator("#exam-pick").selectOption("E2-lookup");
  await wb.getByRole("button", { name: "Run the test" }).click();
  await page.locator("#monitor", { hasText: "on fabric-direct" }).filter({ hasText: "Status: COMPLETED" }).waitFor({ timeout: 60000 });
  await page.locator("#verification-status").waitFor();
  const direct = await page.locator("#verification-status").innerText();
  check("Fabric's own engine runs the same exam and fixed code verifies it", direct === "DETERMINISTICALLY_VERIFIED", direct);

  // Discover: this site, the partner after consent, a declined origin, and the hand-off to Run and verify.
  const disc = page.locator("#discovery-details");
  await disc.getByText("graded by Fabric's code").first().waitFor();
  const own = await disc.locator("tbody tr").first().innerText();
  const short = page.locator("#discovery-table");
  check("the short table says in plain words that Fabric can check this site's 5 tests", /This site\s+Yes\s+\d+\s+5/.test(await short.locator("tbody tr").first().innerText()));
  check("discovery reads this site's passport and its 5 scored exams as Fabric's own", /valid AgentFacts/.test(own) && /5 of 5 graded by Fabric's code/.test(own) && /fabric_bench/.test(own), own.replace(/\s+/g, " "));
  const asked = [];
  page.once("dialog", (d) => { asked.push(d.message()); d.accept(); });
  await page.locator("#discover-url").fill("http://localhost:4174/");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  const partnerRow = disc.locator("tr").filter({ has: page.locator("td:first-child", { hasText: "localhost:4174" }) });
  await partnerRow.getByText("ostrava_belts").waitFor();
  const partner = await partnerRow.innerText();
  check("another origin is read only after the visitor allows it by name", asked.length === 1 && /localhost:4174/.test(asked[0]) && /no key, no chat and no cookies/.test(asked[0]));
  check("the partner has a network and no passport, and that is said plainly", /none published/.test(partner), partner.replace(/\s+/g, " "));
  const declinedHits = [];
  page.on("request", (r) => { if (new URL(r.url()).hostname === "example.org") declinedHits.push(r.url()); });
  page.once("dialog", (d) => d.dismiss());
  await page.locator("#discover-url").fill("https://example.org/");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await disc.locator("tr").filter({ has: page.locator("td:first-child", { hasText: "example.org" }) }).getByText("not read: you declined").first().waitFor();
  check("a declined origin is not contacted and is reported as declined", declinedHits.length === 0, declinedHits.join(", "));
  await short.locator("tr", { hasText: "localhost:4174" }).getByRole("button", { name: "Look inside" }).click();
  await page.locator("#artifact strong", { hasText: /^ostrava_belts$/ }).waitFor();
  const handed = await page.locator("#compat-report").innerText();
  check("a discovered site opens in Run and verify with its own compatibility report", /^Network ostrava_belts/.test(handed), handed.split("\n")[1]);

  // The first screen, as a new visitor sees it: every tool closed, one question, one button.
  const plain = await browser.newContext({ viewport: { width: 375, height: 812 } });
  let wrong = false;
  let guess = false; // answer at once, without any tool
  await routeModel(plain, (body) => {
    const tool = [...body.messages].reverse().find((m) => m.role === "tool");
    if (guess) return { content: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}' };
    if (JSON.stringify(body.messages).includes("48271")) return tool ? { content: "188594812" } : (body.tools ?? []).some((t) => t.function.name === "fabric_math") ? toolCall("fabric_math", { request: "48271 * 3907 + 15" }) : toolCall("website_calculate", { operation: "multiply", a: 48271, b: 3907 });
    return !tool ? toolCall("website_lookup_part", { sku: "QK-12" }) : { content: wrong ? "Part QK-12 costs **1 cent**." : lookupAnswer(tool.content) };
  });
  const first = await plain.newPage();
  await first.goto(WEB+"?lab");
  const ask = first.getByRole("button", { name: "Run the check" });
  await first.getByRole("button", { name: "Add it in the assistant's settings" }).click();
  check("without a key the first screen says so, and leads to the settings", (await ask.isDisabled()) && (await first.locator("#ns-key").isVisible()));
  await saveKey(first, `${WEB}?lab#assistant`, KEY);
  await first.goto(`${WEB}?lab&new`);
  await first.locator("#quick button:enabled").waitFor(); // the page is drawn and the agent is ready
  check("a new visitor sees one question, one button and every tool closed", (await first.locator("details.tool").count()) === 10 && (await first.locator("details.tool[open]").count()) === 0 && (await first.locator("#quick button:visible").count()) === 1);
  await ask.click();
  const result = first.locator("#quick-result");
  await result.waitFor({ timeout: 60000 });
  const said = await result.innerText();
  check("the result is in plain words, and says what was not checked", /Part QK-12 costs 42\.50 euros\. Brannock & Vale sells it\./.test(said) && /Correct/.test(said) && /Looked up/.test(said) && /Not done\s+No second source/.test(said) && !/VERIFIED|sha256|unit_price/.test(said), said.replace(/\s+/g, " "));
  check("the first screen fits a phone", await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await result.getByRole("button", { name: "See the technical details" }).click();
  check("one click opens the technical details of the same run", (await first.locator("#verification-status").isVisible()) && (await first.locator("#verification-status").innerText()) === "DETERMINISTICALLY_VERIFIED");
  wrong = true;
  await ask.click();
  await result.getByText("Wrong", { exact: true }).waitFor({ timeout: 60000 });
  const wrongText = await result.innerText();
  check("a wrong answer is never shown as correct", !/Correct/.test(wrongText) && /costs 1 cent\./.test(wrongText), wrongText.replace(/\s+/g, " "));

  wrong = false;
  guess = true;
  await ask.click();
  await result.getByText("Not looked up", { exact: true }).waitFor({ timeout: 60000 });
  const guessed = await result.innerText();
  check("a right answer given without reading the data is shown as a possible guess", /Correct/.test(guessed) && /it can be a guess/.test(guessed) && (await first.locator("#quick .machine.cannot").count()) === 1, guessed.replace(/\s+/g, " "));
  check("the technical details of that run list no site action", /Site actions used: none/.test(await first.locator("#monitor").innerText()));
  guess = false;
  await first.locator("#quick-pick").selectOption("E1-math");
  await ask.click();
  await result.waitFor({ timeout: 60000 });
  const math = await result.innerText();
  check("the calculator counts also when a helper agent used it", /used the shop's calculator/.test(math) && /Site actions used: calculate \(confirmed\)/.test(await first.locator("#monitor").innerText()), math.replace(/\s+/g, " "));
  await first.locator("#quick-pick").selectOption("E2-lookup");
  wrong = true;

  // The explanations work with the real rule, the real seal and the visitor's own model.
  const play = first.locator("#play");
  const failsAt = [];
  for (const cents of ["4200", "4250", "4300"]) { await first.locator("#play-price").fill(cents); failsAt.push(await play.locator(".machine.fail").count()); }
  check("answering for the agent, only the exact price passes the rule", failsAt.join() === "1,0,1" && (await play.locator(".machine.fail").count()) === 1);
  await play.getByLabel("Say nothing").check();
  check("no answer is not shown as a wrong answer", (await play.locator(".machine.cannot").count()) === 1);
  const file = first.locator("#file");
  await file.getByText("Seal intact.").waitFor();
  await file.getByRole("button", { name: "Change the price to 10 euros" }).click();
  await file.getByText("Seal broken").waitFor();
  check("a changed file breaks its seal, fails its own test and cannot be run", (await file.locator("article").nth(1).locator(".verdict.fail").count()) === 1 && (await file.getByRole("button", { name: "Put the real price back first" }).isDisabled()));
  await file.getByRole("button", { name: "Put the real price back", exact: true }).click();
  await file.getByRole("button", { name: "Run it with my agent" }).click();
  await file.getByText("It worked for them and not for you.").waitFor({ timeout: 60000 });
  wrong = false;
  await file.getByRole("button", { name: "Run it again" }).click();
  await file.getByText("Both agents get the same result.").waitFor({ timeout: 60000 });
  check("the example file runs on the visitor's agent, and the two results are compared as they are", true);
  await file.getByRole("button", { name: "see this one in full" }).click();
  await first.locator("#capsules .capsule").waitFor();
  check("the same file opens in Check a file with the visitor's run", /Your result agrees/.test(await first.locator("#capsules .capsule").innerText()));
  await first.getByRole("button", { name: "Test the secret" }).click();
  check("a use case picks its question on the first screen", (await first.locator("#quick-pick").inputValue()) === "E5-sensitive");
  check("the whole page still fits a phone", await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
} catch (error) {
  console.log("ERROR", error.message.split("\n")[0]);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
