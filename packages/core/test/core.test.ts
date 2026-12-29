import { describe, expect, it } from "vitest";
import {
  EXAMS,
  agentFingerprint,
  canonicalJson,
  capsuleFromExamRun,
  compareRuns,
  examDigest,
  regrade,
  runExamOnEngine,
  sealCapsule,
  validateCapsule,
  verifyCapsule,
  type Capsule,
  type ExamRun,
} from "../src/index.ts";

const network = { max_steps: 12, tools: [{ name: "lead", tools: ["website_lookup_part", "fabric_math"] }, { name: "fabric_math", tools: ["website_calculate"] }] };
const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
const run = (answer: string | null, verdict = "PASS", reason = "price and supplier found"): ExamRun => ({
  exam: exam.id,
  started_at: "2026-12-25T10:00:00.000Z",
  duration_ms: 1200,
  verdict: verdict as ExamRun["verdict"],
  reason,
  answer,
  error: answer == null ? "HTTP 503" : null,
  model_calls: 2,
  resp_models: ["m"],
  prompt_tokens: 200,
  completion_tokens: 20,
  tool_calls: ["website_lookup_part"],
  trace_errors: [],
});
const setup = { network, networkUrl: "https://fabric.example/fabric_bench", model: "gemini-3.5-flash-lite", author: { agent: "fabric-bench" } };
const good = () => capsuleFromExamRun(exam, run('{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}'), setup);

describe("capsules from exam runs", () => {
  it("are valid, sealed and intact", async () => {
    const c = await good();
    expect(validateCapsule(c)).toMatchObject({ ok: true });
    expect(await verifyCapsule(c)).toMatchObject({ ok: true, intact: true });
    expect(c.setup.tools).toEqual(["fabric_math", "website_calculate", "website_lookup_part"]);
    expect(c.setup.limits).toEqual({ max_steps: 12 });
    expect(c.check).toMatchObject({ kind: "exam", exam_id: "E2-lookup", exam_digest: await examDigest(exam) });
  });

  it("claim the result that was recorded, also when it is not a PASS", async () => {
    expect((await good()).claim).toMatch(/Result: PASS\.$/);
    for (const verdict of ["FAIL", "CANNOT CHECK"]) {
      expect((await capsuleFromExamRun(exam, run(verdict === "FAIL" ? "Unknown." : null, verdict), setup)).claim).toContain(`Result: ${verdict}.`);
    }
  });

  it("show any change after sealing, and survive a JSON round trip", async () => {
    const c = await good();
    expect(await verifyCapsule({ ...c, result: { verdict: "PASS", reason: "trust me" } })).toMatchObject({ ok: true, intact: false });
    expect(await verifyCapsule(JSON.parse(JSON.stringify(c)))).toMatchObject({ ok: true, intact: true });
  });

  it("reject unknown fields, bad verdicts, dates, hashes and a missing digest", async () => {
    const c = await good();
    const ok = (data: object) => validateCapsule(data).ok;
    expect(ok({ ...c, extra: 1 })).toBe(false);
    expect(ok({ ...c, result: { verdict: "LGTM", reason: "" } })).toBe(false);
    expect(ok({ ...c, created_at: "yesterday" })).toBe(false);
    expect(ok({ ...c, digest: "abc" })).toBe(false);
    expect(ok({ ...c, check: { kind: "exam", exam_id: "E2", network_url: "https://x/y" } })).toBe(false);
    const { digest: _d, ...noDigest } = c;
    expect(ok(noDigest)).toBe(false);
  });

  it("accept a command check, which only code can re-run", async () => {
    const c = await sealCapsule({ ...(await good()), check: { kind: "command", command: "pnpm test", expect_exit_code: 0 } });
    expect(validateCapsule(c).ok).toBe(true);
    expect(await regrade(c)).toMatchObject({ verdict: "CANNOT CHECK" });
  });
});

describe("regrade", () => {
  it("agrees with an honest capsule", async () => {
    expect(await regrade(await good())).toMatchObject({ verdict: "PASS" });
  });
  it("catches a claimed PASS whose own output fails", async () => {
    const liar = await capsuleFromExamRun(exam, run("QK-12 is cheap."), setup); // claims PASS
    expect(liar.result.verdict).toBe("PASS");
    expect(await regrade(liar)).toMatchObject({ verdict: "FAIL" });
  });
  it("keeps a run that gave no answer as CANNOT CHECK, never a failure", async () => {
    const none = await capsuleFromExamRun(exam, run(null, "CANNOT CHECK", "no answer: HTTP 429"), setup);
    expect(validateCapsule(none).ok).toBe(true);
    expect(none.output.text).toBeUndefined();
    expect(await regrade(none)).toMatchObject({ verdict: "CANNOT CHECK" });
  });
  it("cannot check another version of the exam", async () => {
    const c = await good();
    const other = await sealCapsule({ ...c, check: { ...c.check, exam_digest: "sha256:" + "0".repeat(64) } as Capsule["check"] });
    expect(await regrade(other)).toMatchObject({ verdict: "CANNOT CHECK", reason: expect.stringContaining("another version") });
  });
});

describe("compareRuns", () => {
  it("links a re-run to its parent and compares setups", async () => {
    const author = await good();
    const mine = await capsuleFromExamRun(exam, run("No idea.", "FAIL", "price missing, supplier missing"), { ...setup, model: "other-model", parent: author.digest });
    expect(mine.parent).toBe(author.digest);
    expect(compareRuns(author, mine)).toEqual({ sameNetwork: true, sameModel: false, sameFingerprint: false, agree: false });
    const down = await capsuleFromExamRun(exam, run(null, "CANNOT CHECK", "no answer"), setup);
    expect(compareRuns(author, down).agree).toBeNull();
  });
});

describe("agentFingerprint", () => {
  const s = { network: { tools: [{ name: "a" }] }, model: "m", tools: ["x", "y"], limits: { max_steps: 12 } };
  it("ignores key and tool order", async () => {
    const a = await agentFingerprint(s);
    expect(await agentFingerprint({ limits: { max_steps: 12 }, tools: ["y", "x"], model: "m", network: { tools: [{ name: "a" }] } })).toBe(a);
    expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it("changes with the model or the limits", async () => {
    const a = await agentFingerprint(s);
    expect(await agentFingerprint({ ...s, model: "n" })).not.toBe(a);
    expect(await agentFingerprint({ ...s, limits: { max_steps: 13 } })).not.toBe(a);
  });
  it("canonical JSON sorts nested keys", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })).toBe('{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}');
  });
});

describe("exam runs", () => {
  const engine = (result: unknown) => ({ trace: { events: [] }, loadTop: async () => {}, runTurn: async () => result });
  it("call a turn that returns no text no answer, not a wrong one", async () => {
    for (const result of [undefined, {}, { text: null }]) {
      const r = await runExamOnEngine(engine(result), exam);
      expect([r.answer, r.verdict, r.reason]).toEqual([null, "CANNOT CHECK", "no answer: the runtime returned no text"]);
    }
  });
  it("still grade an empty answer, which the model did give", async () => {
    expect((await runExamOnEngine(engine({ text: "" }), exam)).verdict).toBe("FAIL");
  });
});
