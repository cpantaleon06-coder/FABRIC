// End-to-end check of workspaces, in a real browser with its real IndexedDB: the migration from
// the storage older versions left, isolation between workspaces, saved executions and backups.
//
//   scripts/check/vm.sh up && node tests/e2e/workspace.e2e.mjs
//
// The storage checks run the app's own store.ts and backup.ts in a blank page of the site's origin.
// They show that Fabric's code keeps workspaces apart. They are not proof of tenant isolation on a server.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { capsuleFromExamRun, EXAMS } from "@fabric/core";
import { build } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { checker, launch, lookupAnswer, openTools, routeModel, saveKey, toolCall, WEB } from "./lib.mjs";

const KEY = "fabric-e2e-fake-key-W0RK";
const built = await build({ configFile: false, logLevel: "error", build: { write: false, minify: false, lib: { entry: fileURLToPath(new URL("storage.ts", import.meta.url)), formats: ["es"], fileName: "storage" } } });
const STORAGE = [built].flat()[0].output[0].code;

const network = JSON.parse(readFileSync(new URL("../../apps/web/public/fabric_bench.network.json", import.meta.url), "utf8"));
const exam = EXAMS.find((e) => e.id === "E2-lookup");
const made = (model, parent) => capsuleFromExamRun(exam, { exam: exam.id, started_at: "2026-12-25T10:00:00.000Z", duration_ms: 900, error: null, model_calls: 2, resp_models: [model], prompt_tokens: 300, completion_tokens: 30, tool_calls: ["website_lookup_part"], trace_errors: [], verdict: "PASS", reason: "found", answer: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}' },
  { network, networkUrl: "https://fabric.example/fabric_bench", model, provider: "author.example", author: { agent: "claude-code" }, parent });
const entry = (capsule, n, more = {}) => ({ digest: capsule.digest, capsule, intact: true, regraded: { verdict: "PASS", reason: "found" }, imported_at: `2026-12-2${n}T10:00:00.000Z`, ...more });
const first = await made("model-one");
const OLD = [entry(first, 1, { mine: await made("my-model", first.digest) }), entry(await made("model-two"), 2), entry(await made("model-three"), 3)];

const { check, finish, fail } = checker();
const browser = await launch();
// A blank page of the site's origin with the storage code as window.S, in a browser profile of its own.
async function blank(context) {
  await context.route(`${WEB}__blank`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await context.route(`${WEB}__storage.js`, (r) => r.fulfill({ contentType: "text/javascript", body: STORAGE }));
  const page = await context.newPage();
  await page.goto(`${WEB}__blank`);
  await page.evaluate(async () => {
    window.S = await import("/__storage.js");
    window.refused = (p) => Promise.resolve().then(p).then(() => null, (e) => e.message);
    // The database as it is, opened with no version, so looking never upgrades it.
    window.raw = async () => {
      const db = await new Promise((ok, no) => { const r = indexedDB.open("fabric"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      const out = { version: db.version, stores: [...db.objectStoreNames], rows: {} };
      for (const s of out.stores) out.rows[s] = await new Promise((ok) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => ok(q.result); });
      db.close();
      return out;
    };
  });
  return page;
}
// The storage that versions up to 2026-12-28 left: database version 2, capsules by digest, one key named "receipts".
const makeOld = (page, old, receipt) => page.evaluate(async ({ old, receipt }) => {
  const keys = await S.generateSigningKey();
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open("fabric", 2);
    r.onupgradeneeded = () => { r.result.createObjectStore("capsules", { keyPath: "digest" }); r.result.createObjectStore("keys"); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  await new Promise((ok, no) => {
    const tx = db.transaction(["capsules", "keys"], "readwrite");
    for (const e of old) tx.objectStore("capsules").put(e);
    tx.objectStore("keys").put(keys, "receipts");
    tx.oncomplete = ok; tx.onabort = () => no(tx.error);
  });
  db.close();
  return { key: await S.keyIdOf(await S.publicKeyOf(keys.publicKey)), receipt: await S.signReceipt({ ...receipt, signature: null }, keys) };
}, { old, receipt });
const plain = (rows) => JSON.stringify(rows.map(({ workspace_id: _, ...r }) => r).sort((a, b) => a.digest.localeCompare(b.digest)));

try {
  // Saved executions, through the page itself.
  const context = await browser.newContext({ acceptDownloads: true });
  await openTools(context);
  let hang = false;
  await routeModel(context, (body) => {
    const tool = [...body.messages].reverse().find((m) => m.role === "tool");
    return tool ? { content: lookupAnswer(tool.content) } : toolCall("website_lookup_part", { sku: "QK-12" });
  });
  await context.route("https://generativelanguage.googleapis.com/**/chat/completions", (r) => (hang ? undefined : r.fallback())); // a model that never answers
  const page = await context.newPage();
  await saveKey(page, WEB+"?lab", KEY);
  const wb = page.locator("#workbench");
  const rows = page.locator("#history tbody tr");
  const goTo = async (name) => { await Promise.all([page.waitForEvent("load"), page.locator("#workspace-pick").selectOption({ label: name })]); await page.locator("#workspace-pick option:checked", { hasText: name }).waitFor({ state: "attached" }); };
  const runButton = wb.getByRole("button", { name: "Run the test" });
  const manage = () => page.locator("#workspace > details > summary").click();
  await page.locator("#workspace-pick:enabled").waitFor();
  check("the page opens in the Personal Workspace, with no account", (await page.locator("#workspace-pick option:checked").innerText()) === "Personal Workspace");
  await page.locator("#assistant-status", { hasText: "Assistant connected." }).waitFor();
  check("the page says where the model's requests go before a run", /go to generativelanguage\.googleapis\.com/.test(await page.locator("#model-destination").innerText()), await page.locator("#model-destination").innerText());
  await runButton.click();
  await rows.first().filter({ hasText: "Passed" }).waitFor({ timeout: 60000 });
  const executionId = await page.locator("#monitor code").first().innerText();
  await wb.locator("form.repair input").fill("checked by hand");
  await wb.getByRole("button", { name: "Save my answer" }).click();
  await rows.first().filter({ hasText: "Approved by a person" }).waitFor();

  await page.reload();
  await rows.first().waitFor();
  await rows.first().getByRole("button", { name: /^Open/ }).click();
  await page.locator("#receipt-check").waitFor();
  const reopened = await wb.innerText();
  check("a finished execution opens again after a reload, with its id, state, report and review", reopened.includes(executionId) && /Status: COMPLETED/.test(reopened) && /HUMAN_APPROVED \(technical: DETERMINISTICALLY_VERIFIED\)/.test(reopened) && /checked by hand/.test(reopened));
  check("a saved execution's receipt is checked again when it opens, and still holds", /saved receipt/.test(reopened) && /Consistent/.test(reopened) && /Signed by a key you trust/.test(reopened));

  hang = true;
  await runButton.click();
  await page.locator("#monitor").waitFor();
  await page.waitForTimeout(1500); // more than one save of the growing log
  await page.reload();
  await rows.nth(1).waitFor();
  const cut = (await rows.first().innerText()).replace(/\s+/g, " ");
  check("an interrupted execution is kept as not finished and not verified", /Not finished/.test(cut) && !/Passed|COMPLETED|VERIFIED/.test(cut), cut);
  await rows.first().getByRole("button", { name: /^Open/ }).click();
  const cutOpen = await page.locator("#monitor").innerText();
  check("an interrupted execution keeps the events it had, and shows no result or receipt", /Status: RUNNING/.test(cutOpen) && /fabric_bench/.test(cutOpen) && /Nothing here was checked/.test(await page.locator("#run-result").innerText()) && (await page.locator("#verification-status").count()) === 0 && (await page.locator("button", { hasText: "Download receipt" }).count()) === 0, cutOpen.split("\n")[0]);
  hang = false;

  const [dl] = await (async () => { await manage(); return Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save a backup" }).click()]); })();
  const backupText = readFileSync(await dl.path(), "utf8");
  const backup = JSON.parse(backupText);
  const kept = backup.executions.find((x) => x.receipt);
  check("a saved execution holds its artifact hashes, runtime, times, report and receipt", /^sha256:/.test(kept.artifact.network_hash) && /^sha256:/.test(kept.artifact.artifact_hash) && kept.runtime.id === "oaw-browser" && !!kept.runtime.version && kept.created_at < kept.completed_at && kept.verification.schema === "fabric.verification/1" && kept.receipt.events.length > 5);
  check("no saved execution holds the provider key or the prompt", !backupText.includes(KEY) && !backupText.includes(JSON.stringify(exam.prompt).slice(1, 60)));
  check("a receipt names no workspace", !/workspace/i.test(JSON.stringify(kept.receipt)));
  check("a backup holds no signing key, no provider key and no workspace id", !/privateKey|CryptoKey|"d":|workspace_id/.test(backupText) && !backupText.includes(KEY));

  await page.locator("#workspace-new").fill("Client A");
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Create and open" }).click()]);
  await page.locator("#workspace-pick option:checked", { hasText: "Client A" }).waitFor({ state: "attached" });
  await page.locator("#workspace > details > summary").waitFor();
  check("a new workspace opens empty: no runs of another workspace are shown", (await rows.count()) === 0 && (await page.locator("article.capsule").count()) === 0);
  await page.locator("#runtime-pick, #manifest-url").first().waitFor();
  await page.locator("#exam-pick").selectOption("E1-math");
  await page.waitForTimeout(300);
  await goTo("Personal Workspace");
  await rows.nth(1).waitFor();
  const personalExam = await page.locator("#exam-pick").inputValue();
  await goTo("Client A");
  await page.waitForFunction(() => document.querySelector("#exam-pick").value === "E1-math");
  check("each workspace keeps its own choices", personalExam === "E2-lookup", `Personal: ${personalExam}, Client A: E1-math`);
  await page.reload();
  await page.locator("#workspace-pick:enabled").waitFor();
  check("the tab stays in its workspace after a reload", (await page.locator("#workspace-pick option:checked").innerText()) === "Client A");

  await manage();
  await page.locator("#workspace-file").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(backupText) });
  await page.locator("#workspace-imported").waitFor();
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Open it" }).click()]);
  await rows.nth(1).waitFor();
  await rows.nth(1).getByRole("button", { name: /^Open/ }).click();
  await page.locator("#receipt-check").waitFor();
  const restored = await wb.innerText();
  check("a backup opens as a new workspace, and its receipt names a signer this workspace does not trust", (await rows.count()) === 2 && /Consistent/.test(restored) && /not one you trust/.test(restored) && /From a backup file/.test(restored) && (await page.locator("#workspace-pick option").count()) === 3);
  await manage();
  page.once("dialog", (d) => d.accept());
  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Delete this workspace" }).click()]);
  await rows.nth(1).waitFor();
  check("deleting a workspace returns to the Personal Workspace, whose runs are intact", (await page.locator("#workspace-pick option:checked").innerText()) === "Personal Workspace" && (await page.locator("#workspace-pick option").count()) === 2 && (await rows.count()) === 2);

  // Migration of older storage, each case in a new browser profile.
  const oldContext = await browser.newContext();
  const m = await blank(oldContext);
  const old = await makeOld(m, OLD, kept.receipt);
  const broken = await m.evaluate(async () => {
    const add = IDBObjectStore.prototype.add;
    let n = 0;
    IDBObjectStore.prototype.add = function (...a) { if (this.name === "workspace_capsules" && ++n === 2) throw new Error("stopped halfway"); return add.apply(this, a); };
    const why = await refused(() => S.listWorkspaces());
    IDBObjectStore.prototype.add = add;
    return { why, db: await raw() };
  });
  check("migration: one that fails halfway leaves the old storage whole", !!broken.why && broken.db.version === 2 && plain(broken.db.rows.capsules) === plain(OLD) && broken.db.rows.keys.length === 1 && !broken.db.stores.includes("workspaces"), broken.why);
  const m2 = await blank(oldContext); // a second tab opens at the same time
  await Promise.all([m.evaluate(() => S.listWorkspaces()), m2.evaluate(() => S.listWorkspaces())]);
  const after = await m.evaluate(async (receipt) => {
    const [w, ...more] = await S.listWorkspaces();
    const ws = S.openWorkspace(w.id);
    const keys = await ws.signingKey();
    const key = await S.keyIdOf(await S.publicKeyOf(keys.publicKey));
    return { w, more: more.length, capsules: await ws.listCapsules(), key, extractable: keys.privateKey.extractable, check: await S.verifyReceipt(receipt, { trustedKeys: [key] }), db: await raw() };
  }, old.receipt);
  check("migration: the next try, from two tabs at once, moves every capsule and re-run unchanged to one Personal Workspace", after.db.version === 3 && after.more === 0 && after.w.name === "Personal Workspace" && plain(after.capsules) === plain(OLD) && after.capsules.every((c) => c.workspace_id === after.w.id));
  check("migration: the signing key is the same one, and still cannot be exported", after.key === old.key && after.extractable === false && after.db.rows.keys.length === 1);
  check("migration: a receipt signed before it still verifies, by a key the workspace trusts", after.check.valid && after.check.signer?.trusted === true, after.check.problems.join("; "));
  await m.reload();
  const twice = await (await blank(oldContext)).evaluate(async () => { await S.listWorkspaces(); return raw(); });
  check("migration: opening it again changes nothing", JSON.stringify(twice.rows.workspace_capsules) === JSON.stringify(after.db.rows.workspace_capsules) && twice.rows.workspaces.length === 1 && !twice.stores.includes("capsules"));
  const held = await blank(await browser.newContext());
  await makeOld(held, OLD, kept.receipt);
  const wait = await held.evaluate(async () => {
    const tab = await new Promise((ok) => { const r = indexedDB.open("fabric", 2); r.onsuccess = () => ok(r.result); }); // an older page that keeps it open
    const why = await refused(() => S.listWorkspaces());
    const still = tab.version;
    tab.close();
    return { why, still, after: (await S.openWorkspace(S.PERSONAL).listCapsules()).length };
  });
  check("migration: while an older tab holds the storage it asks to close it, then finishes", /close it and reload/.test(wait.why ?? "") && wait.still === 2 && wait.after === OLD.length, wait.why);
  const fresh = await (await blank(await browser.newContext())).evaluate(async () => { await S.listWorkspaces(); return raw(); });
  check("migration: a browser with no older storage gets one empty Personal Workspace", fresh.version === 3 && fresh.rows.workspaces.length === 1 && fresh.rows.workspace_capsules.length === 0);

  // Isolation, below the interface: two storages of the same database.
  const iso = await (await blank(await browser.newContext())).evaluate(async ({ entries, record }) => {
    const [idA, idB] = [await S.createWorkspace("A"), await S.createWorkspace("B")];
    const [a, b, p] = [S.openWorkspace(idA), S.openWorkspace(idB), S.openWorkspace(S.PERSONAL)];
    const keyId = async (w) => S.keyIdOf(await S.publicKeyOf((await w.signingKey()).publicKey));
    await a.putCapsule(entries[0]);
    await b.putCapsule(entries[0]); // the same capsule in both
    await b.putCapsule(entries[1]);
    await b.putExecution(record);
    const r = {};
    r.readCapsules = [(await a.listCapsules()).length, (await a.getCapsule(entries[1].digest)) ?? null];
    r.readRuns = [(await a.listExecutions()).length, (await a.getExecution(record.execution_id)) ?? null];
    await a.deleteExecution(record.execution_id);
    await a.deleteCapsule(entries[1].digest);
    await a.putCapsule({ ...entries[0], imported_at: "changed in A" });
    r.bAfter = [(await b.listCapsules()).length, (await b.listExecutions()).length, (await b.getCapsule(entries[0].digest)).imported_at];
    const theirs = await b.getExecution(record.execution_id);
    r.forged = await refused(() => a.putExecution(theirs));
    const [ka, kb, kp] = [await keyId(a), await keyId(b), await keyId(p)];
    r.keys = new Set([ka, kb, kp]).size;
    const signedByA = await S.signReceipt(record.receipt, await a.signingKey());
    r.trust = [(await S.verifyReceipt(signedByA, { trustedKeys: [ka] })).signer.trusted, (await S.verifyReceipt(signedByA, { trustedKeys: [kb] })).signer.trusted];
    r.keyTabs = new Set(await Promise.all([1, 2, 3].map(async () => keyId(S.openWorkspace(idA))))).size; // as three tabs
    const id = await S.createWorkspace("C");
    r.race = new Set(await Promise.all([1, 2, 3].map(() => keyId(S.openWorkspace(id))))).size; // three first uses at once
    await a.saveSettings({ exam_id: "E1-math" });
    r.settings = [(await a.info()).settings, (await b.info()).settings];
    const out = await S.exportWorkspace(a);
    r.exported = [out.capsules.length, out.executions.length, JSON.stringify(out).includes(entries[1].digest)];
    await S.deleteWorkspace(idA);
    r.gone = [await refused(() => a.putCapsule(entries[0])), await refused(() => a.saveSettings({})), await refused(() => S.openWorkspace(idA).signingKey())];
    const db = await raw();
    r.left = [db.rows.workspace_capsules.filter((c) => c.workspace_id === idA).length, (await b.listCapsules()).length, (await b.listExecutions()).length, (await keyId(S.openWorkspace(idB))) === kb, db.rows.keys.length];
    r.personal = await refused(() => S.deleteWorkspace(S.PERSONAL));
    return r;
  }, { entries: OLD, record: kept });
  const is = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  check("isolation: workspace A cannot read workspace B's capsules", is(iso.readCapsules, [1, null]));
  check("isolation: workspace A cannot read workspace B's executions", is(iso.readRuns, [0, null]));
  check("isolation: workspace A cannot delete or change workspace B's receipts and capsules, even with their ids", is(iso.bAfter, [2, 1, OLD[0].imported_at]), JSON.stringify(iso.bAfter));
  check("isolation: a record that names workspace B is refused by workspace A", /belongs to another workspace/.test(iso.forged ?? ""));
  check("isolation: each workspace signs with its own key, and does not trust another's", iso.keys === 3 && is(iso.trust, [true, false]));
  check("isolation: tabs of one workspace share one key, also when they make it at the same moment", iso.keyTabs === 1 && iso.race === 1);
  check("isolation: choices and backups hold only their own workspace", is(iso.settings, [{ exam_id: "E1-math" }, {}]) && is(iso.exported, [1, 0, false]));
  check("isolation: a deleted workspace takes nothing else with it, and nothing can be written to it later", iso.gone.every((x) => /was deleted/.test(x ?? "")) && is(iso.left, [0, 2, 1, true, 3]), JSON.stringify([iso.gone, iso.left]));
  check("isolation: the Personal Workspace cannot be deleted", /cannot be deleted/.test(iso.personal ?? ""));

  // A backup is an untrusted file.
  const bad = structuredClone(backup);
  const copy = (change) => { const x = structuredClone(kept); change(x); bad.executions.push(x); };
  bad.executions = [structuredClone(kept)];
  copy((x) => { x.execution_id = "11111111-0000-4000-8000-000000000000"; }); // another run's receipt
  copy((x) => { x.receipt.result.payload.text = "QK-12 costs 1 euro."; });
  copy((x) => { x.verification.status = "INDEPENDENTLY_VERIFIED"; }); // a report that claims more than its receipt
  copy((x) => { x.verification.claims[0].label = "VERIFIED"; });
  copy((x) => { x.verification.stages[0].detail = [{ not: "text" }]; });
  copy((x) => { x.receipt = null; }); // a report with nothing under it
  bad.executions.push(null, { execution_id: 5 });
  bad.capsules = [{ ...OLD[0], intact: true, regraded: { verdict: "PASS", reason: "trust me" }, capsule: { ...OLD[0].capsule, claim: "Edited after sealing." } }, { capsule: { hello: 1 } }];
  bad.settings = { exam_id: "E1-math", manifest_url: 7, api_key: "x" };
  bad.id = "personal";
  const imp = await (await blank(await browser.newContext())).evaluate(async (bad) => {
    const { id, notes } = await S.importWorkspace(bad);
    const ws = S.openWorkspace(id);
    const r = { id, notes, runs: await ws.listExecutions(), capsules: await ws.listCapsules(), settings: (await ws.info()).settings, personal: (await S.openWorkspace(S.PERSONAL).listExecutions()).length };
    r.junk = [await refused(() => S.importWorkspace({ hello: 1 })), await refused(() => S.importWorkspace(null))];
    r.count = (await S.listWorkspaces()).length;
    return r;
  }, bad);
  check("a backup's edited receipts, inflated reports and junk are left out, each with its reason", imp.runs.length === 1 && imp.notes.length === 9 && imp.runs[0].imported === true, imp.notes.join(" | "));
  check("a backup cannot vouch for its own seals or grades", imp.capsules.length === 1 && imp.capsules[0].intact === false && imp.capsules[0].regraded.reason !== "trust me");
  check("a backup never lands in an existing workspace, and only known choices come in", imp.id !== "personal" && imp.personal === 0 && is(imp.settings, { exam_id: "E1-math" }));
  check("a file that is not a backup is refused and makes no workspace", imp.junk.every((x) => /not a Fabric workspace backup/.test(x ?? "")) && imp.count === 2);
} catch (error) {
  console.log("ERROR", error.message.split("\n")[0]);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
