// Citations, contradictions, approvals, cost and the exported file, with a scripted agent.
import { canonicalJson, sha256 } from "@fabric/core";
import { describe, expect, it } from "vitest";
import { ASK_ALWAYS, assessDocuments, decideDocumentReview, generateSigningKey, keyIdOf, MAX_DOCUMENT_TEXT, publicKeyOf, runDocumentReview, verifyDocumentReview, type Approvals, type DocumentReview } from "../src/index.ts";

const MANUAL = { name: "manual.txt", text: "Pump manual\n\nThe coolant filter must be replaced every 640 operating\nhours. Use part LM-330." };
const BULLETIN = { name: "bulletin.txt", text: "Service bulletin 7\nThe coolant filter must be replaced every 500 operating hours.\nPumps carry a 2 year warranty." };
const NEVER: Approvals = { send: false, conflict: false, final: false };
const finding = (document: string, quote: string, value: string, fact = "filter interval") => ({ fact, value, document, quote });
const one = finding("D1", "The coolant filter must be replaced every 640 operating hours.", "640 operating hours");
const two = finding("D2", "The coolant filter must be replaced every 500 operating hours.", "500 operating hours");
const reply = (answer: string, ...findings: object[]) => JSON.stringify({ answer, findings });

async function review(content: string, o: any = {}) {
  const sent: string[] = [];
  const r = await runDocumentReview({
    question: "How often is the coolant filter replaced?", documents: [MANUAL], approvals: NEVER, target: "model.test", ask: () => true,
    chat: async (p) => { sent.push(p); return { content, model: "scripted", finishReason: "stop", usage: { prompt_tokens: 1000, completion_tokens: 200 } }; }, ...o,
  });
  return { r, sent };
}
// What someone who edits a file and works its hash out again would hand over.
async function forge(r: DocumentReview, change: (r: any) => void) {
  const x = structuredClone(r) as any;
  change(x);
  const { review_hash: _, signature: __, ...body } = x;
  return { ...body, review_hash: await sha256(canonicalJson(body)), signature: null };
}

describe("citations", () => {
  it("finds a quote in its original across a line break, and says where", async () => {
    const { r } = await review("```json\n" + reply("Every 640 hours.", one) + "\n```");
    expect(r.assessment.verdict).toBe("PASS");
    const { place } = r.assessment.citations[0];
    expect(place!.line).toBe(3);
    expect(MANUAL.text.slice(place!.start, place!.end)).toBe("The coolant filter must be replaced every 640 operating\nhours.");
  });
  it.each([
    ["an invented quote", finding("D1", "The coolant filter must be replaced every 900 operating hours.", "900"), /not in manual/],
    ["a document that does not exist", finding("D9", one.quote, "640"), /no document D9/],
    ["a value its quote does not hold", finding("D1", one.quote, "64"), /does not say 64/],
    ["a quote that starts inside a number", finding("D1", "40 operating hours. Use part LM-330", "40"), /not in manual/],
    ["a quote too short to show anything", finding("D1", "640", "640"), /not in manual/],
  ])("fails %s", async (_, f, why) => {
    const { r } = await review(reply("x", one, f));
    expect(r.assessment.verdict).toBe("FAIL");
    expect(r.assessment.citations[1].problem).toMatch(why);
  });
  it("gives no verdict to an answer with no citation, another format or a number no quote holds", async () => {
    for (const content of [reply("Every 640 hours."), "Every 640 hours.", reply("Every 640 hours, or 26 days.", one)]) expect((await review(content)).r.assessment.verdict).toBe("CANNOT CHECK");
    expect((await review(reply("1. Every 640 hours, or 26 days.", one))).r.assessment.loose_numbers).toEqual(["26"]);
  });
});

describe("contradictions", () => {
  const documents = [MANUAL, BULLETIN];
  it("shows both values the agent cited for one fact, once", async () => {
    const { r } = await review(reply("They differ: 640 and 500.", one, two), { documents });
    expect(r.assessment.verdict).toBe("CANNOT CHECK");
    expect(r.assessment.conflicts.map((c) => [c.kind, c.sides.map((s) => s.value)])).toEqual([["cited", ["640 operating hours", "500 operating hours"]]]);
  });
  it("finds one the agent left out, without the agent", async () => {
    const texts = [MANUAL.text.replace("operating\nhours", "operating hours"), BULLETIN.text];
    const { r } = await review(reply("Every 640 hours.", one), { documents: texts.map((text, i) => ({ name: `${i}.txt`, text })) });
    expect(r.assessment.verdict).toBe("CANNOT CHECK");
    expect(r.assessment.conflicts[0]).toMatchObject({ kind: "text", sides: [{ document: "D1", value: "640" }, { document: "D2", value: "500" }] });
  });
  it("shows a difference the answer does not use, and does not let it hold back the answer", async () => {
    const texts = [`${BULLETIN.text}\nThe spindle is checked weekly.`, BULLETIN.text.replace("500", "640")];
    const { r } = await review(reply("Weekly.", finding("D1", "The spindle is checked weekly.", "weekly", "spindle")), { approvals: ASK_ALWAYS, documents: texts.map((text, i) => ({ name: `${i}.txt`, text })) });
    expect(r.assessment.conflicts).toMatchObject([{ in_answer: false, decided: false }]);
    expect([r.assessment.verdict, r.assessment.waiting]).toEqual(["PASS", ["final"]]);
  });
  it("tells a sign, a unit and a part number apart", async () => {
    const pair = async (a: string, b: string) => (await review(reply("x", finding("D1", a, a), finding("D2", b, b)), { documents: [{ name: "a", text: a }, { name: "b", text: b }] })).r.assessment.conflicts.length;
    expect(await pair("Store it at -5 °C", "Store it at 5 °C")).toBe(1);
    expect(await pair("It costs 10 $ each", "It costs 10 € each")).toBe(1);
    expect(await pair("It costs 10 € each", "It costs  10 € each")).toBe(0);
    const codes = (await review(reply("x"), { documents: [{ name: "a", text: "Part LM-330 costs 10 euros today." }, { name: "b", text: "Part LM-440 costs 12 euros today." }] })).r;
    expect(codes.assessment.conflicts).toEqual([]);
  });
  it("stays quick on the most text it takes, and says it did not compare all of it", async () => {
    const text = Array.from({ length: 2000 }, (_, i) => `The part in shelf row has ${i} pieces.`).join("\n");
    const at = performance.now();
    const { r } = await review(reply("x"), { documents: [{ name: "a", text }, { name: "b", text }] });
    expect(r.assessment.compared_all).toBe(false);
    expect(performance.now() - at).toBeLessThan(3000);
    await expect(review("x", { documents: [{ name: "a", text: "a".repeat(MAX_DOCUMENT_TEXT + 1) }] })).rejects.toThrow(/characters/);
  });
});

describe("approvals and the log", () => {
  it("sends nothing when the person says no, and records it", async () => {
    const { r, sent } = await review("", { approvals: ASK_ALWAYS, ask: () => false });
    expect(sent).toEqual([]);
    expect(r.events.map((e) => [e.type, e.actor])).toEqual([["envelope", "fabric"], ["consent", "visitor"], ["validation", "fabric"]]);
    expect((await verifyDocumentReview(r)).valid).toBe(true);
  });
  it("waits for the differences, then for the answer, and a decision never changes the verdict", async () => {
    let { r } = await review(reply("They differ.", one, two), { documents: [MANUAL, BULLETIN], approvals: ASK_ALWAYS });
    expect([r.assessment.approval, r.assessment.waiting]).toEqual(["WAITING", ["conflict", "final"]]);
    await expect(decideDocumentReview(r, { step: "final", decision: "APPROVED" })).rejects.toThrow(/first/);
    await expect(decideDocumentReview(r, { step: "conflict", conflict: r.assessment.conflicts[0].id, keep: 2 })).rejects.toThrow();
    r = await decideDocumentReview(r, { step: "conflict", conflict: r.assessment.conflicts[0].id, keep: 1, note: " newer " });
    r = await decideDocumentReview(r, { step: "final", decision: "APPROVED" });
    expect([r.assessment.approval, r.assessment.verdict, r.assessment.conflicts[0].keep]).toEqual(["APPROVED", "CANNOT CHECK", 1]);
    expect(r.events.filter((e) => e.type === "review").map((e) => e.data.note)).toEqual(["newer", null]);
    expect((await verifyDocumentReview(r)).valid).toBe(true);
  });
  it("asks for nothing when the person turned the approvals off", async () => {
    const { r } = await review(reply("They differ.", one, two), { documents: [MANUAL, BULLETIN], ask: () => { throw new Error("asked"); } });
    expect([r.assessment.approval, r.events[1].data.mode]).toEqual(["NOT NEEDED", "rule"]);
  });
  it("counts tokens and money, and a failed call makes the total unknown", async () => {
    const { r } = await review(reply("x", one), { price: { input: 0.5, output: 2 } });
    expect(r.assessment.use).toEqual({ calls: 1, prompt_tokens: 1000, completion_tokens: 200, usd: 0.0009 });
    const kept: DocumentReview[] = [];
    const failed = (await review("", { chat: async () => { throw new Error("secret"); }, explain: () => "no network", keep: async (x: DocumentReview) => { kept.push(x); } })).r;
    expect(failed.assessment.use).toEqual({ calls: 1, prompt_tokens: null, completion_tokens: null, usd: null });
    expect(JSON.stringify(failed)).not.toContain("secret");
    // Kept before the call as well, and what came later did not change that copy.
    expect(kept.map((x) => x.events.length)).toEqual([2, 5]);
    for (const x of kept) expect((await verifyDocumentReview(x)).problems).toEqual([]);
  });
});

describe("the exported file", () => {
  it("is worked out again from its own content, and names its signer", async () => {
    const keys = await generateSigningKey();
    const id = await keyIdOf(await publicKeyOf(keys.publicKey));
    const { r } = await review(reply("Every 640 hours.", one), { keys });
    const copy = JSON.parse(JSON.stringify(r));
    expect(await verifyDocumentReview(copy, { trustedKeys: [id] })).toMatchObject({ valid: true, signer: { key_id: id, trusted: true } });
    expect(assessDocuments(copy)).toEqual(r.assessment);
  });
  it.each<[string, (r: any) => void, RegExp]>([
    ["a better verdict", (r) => { r.assessment.verdict = "PASS"; }, /do not follow/],
    ["another document text", (r) => { r.documents[0].text = r.documents[0].text.replace("640", "500"); }, /not the one that was read/],
    ["another reply", (r) => { r.reply = r.reply.replace("differ", "agree"); }, /reply is not the one/],
    ["an approval that was never asked for", (r) => { r.approvals.final = false; }, /other approvals/],
    ["a decision taken out of the log", (r) => { r.events.splice(-1); }, /do not follow/],
    ["sending without the approval", (r) => { r.events.splice(1, 1); }, /without the approval/],
  ])("refuses %s, even with its hash worked out again", async (_, change, why) => {
    let { r } = await review(reply("They differ.", one, two), { documents: [MANUAL, BULLETIN], approvals: ASK_ALWAYS });
    r = await decideDocumentReview(r, { step: "conflict", conflict: r.assessment.conflicts[0].id, keep: 0 });
    const c = await verifyDocumentReview(await forge(r, change));
    expect(c.valid).toBe(false);
    expect(c.problems.join("\n")).toMatch(why);
  });
  it("refuses a changed file by its signature, and anything that is not one", async () => {
    const { r } = await review(reply("Every 640 hours.", one), { keys: await generateSigningKey() });
    expect((await verifyDocumentReview({ ...(await forge(r, (x) => { x.question = "Another?"; })), signature: r.signature })).problems.join()).toMatch(/signature/);
    for (const x of [null, 3, {}, { ...r, documents: null }, { ...r, approvals: {} }, { ...r, events: "x" }]) expect((await verifyDocumentReview(x)).valid).toBe(false);
  });
});
