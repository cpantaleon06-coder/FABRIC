// End-to-end check of the Run and verify workbench: runtime explorer, artifact inspection,
// one run on a scripted model, the verification stages, and receipt checks.
//
//   scripts/vm.sh up && node e2e/exec.e2e.mjs
import { readFileSync } from "node:fs";
import { checker, launch, routeModel, saveKey, toolCall, WEB } from "./lib.mjs";

const KEY = "fabric-e2e-fake-key-EX3C";
const { check, finish, fail } = checker();
const browser = await launch();
const context = await browser.newContext({ acceptDownloads: true });
await routeModel(context, (body) => {
  const tool = [...body.messages].reverse().find((m) => m.role === "tool");
  return tool ? { content: `From the shop: ${tool.content}` } : toolCall("website_lookup_part", { sku: "QK-12" });
});

try {
  const page = await context.newPage();
  await saveKey(page, WEB, KEY);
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

  await wb.getByRole("button", { name: "Inspect, run and verify" }).click();
  await page.locator("#verification-status").waitFor({ timeout: 60000 });
  const status = await page.locator("#verification-status").innerText();
  check("fixed code verifies the answer, and the page does not call it independently verified", status === "DETERMINISTICALLY_VERIFIED", status);
  const monitor = await page.locator("#monitor").innerText();
  check("the monitor shows the execution id and a completed state", /Status: COMPLETED/.test(monitor) && /[0-9a-f-]{36}/.test(monitor));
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
  const tampered = JSON.parse(receiptText);
  tampered.result.payload.text = "QK-12 costs 1 euro.";
  await page.locator("#receipt-file").setInputFiles({ name: "tampered.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(tampered)) });
  await page.locator("#receipt-check", { hasText: "tampered.json" }).waitFor();
  const bad = await page.locator("#receipt-check").innerText();
  check("an edited receipt is caught", /Problems found/.test(bad) && /payload does not match/.test(bad));

  await page.locator("#exam-pick").selectOption({ index: 0 }); // picking another exam must not change what the review re-checks
  await wb.locator("form.repair input").fill("checked against the shop page");
  await wb.getByRole("button", { name: "Record review" }).click();
  await page.locator("#verification-status", { hasText: "HUMAN_APPROVED" }).waitFor();
  const after = await page.locator("#workbench").innerText();
  check("a human approval is recorded apart from the technical status", /HUMAN_APPROVED \(technical: DETERMINISTICALLY_VERIFIED\)/.test(after));
} catch (error) {
  console.log("ERROR", error.message.split("\n")[0]);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
