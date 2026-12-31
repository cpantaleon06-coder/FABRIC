import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { checker, launch, openTools, routeModel, saveKey, WEB } from "./lib.mjs";

const { check, finish, fail } = checker();
const browser = await launch();
try {
  const context = await browser.newContext();
  await openTools(context);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", console.error);
  const calls = [], reviews = [];
  await routeModel(context, body => {
    if(body.messages[0].content.startsWith("Treat supplied data")){
      reviews.push(body.messages[0].content);
      return {content:[JSON.stringify({decision:"revise",change:"clarify"}),"Updated draft",JSON.stringify({decision:"approve"})][reviews.length-1]};
    }
    calls.push(body.messages[0].content);
    return { content: "Reply " + calls.length };
  });
  const url = WEB;
  await page.goto(url);
  const goal = page.getByLabel("What should the team deliver?");
  await goal.fill("Prepare a release");
  await page.getByText("Focus mode").click();
  assert.equal(await page.getByRole("navigation",{name:"Projects"}).count(),0);
  await page.getByLabel("Source material").fill("Release");
  await page.getByLabel("Source material").selectText();
  await page.getByText("Bold",{exact:true}).click();
  assert.equal(await page.getByLabel("Source material").inputValue(),"**Release**");
  await page.getByText("Show panels").click();
  await page.locator("aside summary").filter({hasText:"Planner"}).click();
  await page.getByLabel("Planner answer",{exact:true}).fill("Manual notes");
  await page.getByText("Saved locally", {exact:true}).waitFor();
  await page.reload();
  await page.locator("#studio").getByText("Manual", {exact:true}).waitFor();
  assert.equal(await goal.inputValue(), "Prepare a release");
  const key = "AQ.fabric-e2e-fake-key-studio";
  const model = "gemini-3.5-flash-lite";
  await context.route("**/models", route => route.fulfill({ json: { data: [{ id: model }, { id: "scripted" }] } }));
  await saveKey(page, url, key);
  assert.equal(await page.locator("#ns-model").inputValue(), model);
  await page.getByLabel("Pause before editor").check();
  await page.getByText("Run remaining agents").click();
  const approve=page.getByText("Approve and run editor",{exact:true});
  await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.textContent==="Approve and run editor" && !b.disabled));
  assert.equal(calls.length,1);
  await approve.click();
  await page.getByText("Draft ready", {exact:true}).waitFor();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes("Manual notes") && calls[1].includes("Reply 1"));
  await page.getByText("+ New task").click();
  await goal.fill("Second task");
  let failReviewer = true;
  await context.route("**/chat/completions", route => {
    if (failReviewer && route.request().postDataJSON().messages[0].content.startsWith("Identify risks")) {
      failReviewer = false;
      return route.abort("connectionfailed");
    }
    return route.fallback();
  });
  await page.getByText("Run team", {exact:true}).click();
  await page.getByText(/Reviewer. Connection failed/).waitFor();
  await page.getByText("Run remaining agents").waitFor();
  assert.equal(calls.length, 3);
  assert.equal(await page.getByLabel("Planner answer",{exact:true}).inputValue(), "Reply 3");
  await page.getByText("Run remaining agents").click();
  await page.getByText("Draft ready", {exact:true}).waitFor();
  assert.equal(calls.length, 5);
  assert.ok(calls[4].includes("Reply 3") && calls[4].includes("Reply 4"));
  await page.getByText("Adaptive review",{exact:true}).click();
  await page.getByLabel("Invite Planner").check();
  await page.getByText("Start review",{exact:true}).click();
  await page.getByText(/Active reviewers approved/).waitFor();
  assert.equal(reviews.length,3);
  assert.ok(reviews[2].includes("Updated draft"));
  assert.equal(await page.getByLabel("Edit result",{exact:true}).inputValue(),"Reply 5");
  await page.reload();
  await page.getByText("Draft ready", {exact:true}).waitFor();
  assert.equal(await page.getByText("Role 2 · 2 / 5 calls used",{exact:true}).count(),1);
  assert.equal(await page.getByLabel("Editor answer").inputValue(), "Reply 5");
  await page.getByRole("button", {name:"Prepare a release"}).click();
  assert.equal(await page.getByLabel("Editor answer").inputValue(), "Reply 2");
  await page.locator("#workspace > details > summary").click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByText("Save a backup").click()]);
  const backup = await readFile(await file.path(), "utf8");
  assert.ok(!backup.includes(key));
  assert.equal(JSON.parse(backup).projects.length, 2);
  await page.locator("#workspace-file").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  await page.locator("#workspace-imported button").click();
  await page.getByText("Imported", {exact:true}).first().waitFor();
  assert.equal(await page.getByText("Role 2 · 2 / 5 calls used",{exact:true}).count(),1);
  assert.equal(await page.getByLabel("Editor answer").inputValue(), "Reply 5");
  assert.equal(calls.length, 5);
  await page.locator(".ns-settings > summary").click();
  await page.locator(".ns-settings-advanced > summary").click();
  await page.locator("#ns-model").fill("scripted");
  await Promise.all([page.waitForEvent("load"), page.locator("#ns-apply").click()]);
  assert.equal(await page.locator("#ns-model").inputValue(), "scripted");
  await page.getByText("+ New task").click();
  assert.equal(await page.locator("#quick, #install").count(), 0);
  await goal.fill("Release notes");
  await page.locator('input[accept=".txt,.md,.csv"]').setInputFiles({
    name:"notes.md",mimeType:"text/markdown",buffer:Buffer.from("Deployment approved")
  });
  await page.getByText("Saved locally",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("Source material").inputValue(),"Deployment approved");
  await page.getByText("Review criteria").click();
  await page.getByLabel(/Required phrases/).fill("Approved\nRelease date");
  const remove=page.getByRole("button",{name:"Remove contributor"});
  await remove.click();
  await remove.click();
  await page.locator("aside summary").filter({hasText:"Editor"}).click();
  await page.getByLabel("Editor answer").fill("Approved");
  await page.getByText("Missing · Release date",{exact:true}).waitFor();
  await page.getByText("Revise as new task").click();
  await page.getByText("Add contributor",{exact:true}).click();
  await page.locator("aside summary").filter({hasText:"Planner"}).click();
  await page.locator("aside summary").filter({hasText:"Editor"}).click();
  await page.getByLabel("Planner answer",{exact:true}).fill("Proposal");
  await page.getByLabel("Editor answer").fill("Approved. Release date confirmed.");
  await page.getByText("Saved locally",{exact:true}).waitFor();
  await page.reload();
  await page.getByText(/2 of 2 required phrases found/).waitFor();
  assert.equal(await page.getByLabel("Planner answer",{exact:true}).inputValue(),"Proposal");
  assert.equal(await page.getByRole("button",{name:"Release notes",exact:true}).count(),2);
  check("own source, optional contributors, revision and phrase checks",true);
  check("manual handoff, model calls, a failed call, synthesis, persistence and task switching", true);
} catch (error) {
  console.log(`ERROR ${error.stack.slice(0,1400)}`);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
