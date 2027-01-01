import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPassport, capsuleFromExamRun, EXAMS, examDigest, regrade, sealCapsule, validatePassport, verifyCapsule } from "../src/index.ts";

const site = new URL("../../../apps/web/public/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("agent-manifest.json", site), "utf8"));
const network = JSON.parse(readFileSync(new URL("fabric_bench.network.json", site), "utf8"));
const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
const run = (verdict: "PASS" | "FAIL" | "CANNOT CHECK", answer: string | null) => ({ exam: exam.id, started_at: "2026-12-25T10:00:00.000Z", duration_ms: 1, error: null, model_calls: 1, resp_models: [], prompt_tokens: null, completion_tokens: null, tool_calls: [], trace_errors: [], verdict, reason: "", answer });
const make = (verdict: "PASS" | "FAIL" | "CANNOT CHECK", answer: string | null, model = "m1", url = "https://site.test/fabric_bench") => capsuleFromExamRun(exam, run(verdict, answer), { network, networkUrl: url, model });
const good = '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}';

describe("passport", () => {
  it("has the file behind every score it publishes, and each one still grades the same", async () => {
    const dir = new URL("../../../docs/results/capsules/", import.meta.url);
    const files = readdirSync(dir).map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")));
    for (const c of files) {
      expect(await verifyCapsule(c), c.id).toMatchObject({ ok: true, intact: true });
      expect((await regrade(c)).verdict, c.id).toBe(c.result.verdict);
    }
    const published = JSON.parse(readFileSync(new URL("agent-facts.json", site), "utf8")).fabric.scores.flatMap((s: any) => s.capsules);
    expect(files.map((c) => c.digest)).toEqual(expect.arrayContaining(published));
  });
  it("meets the AgentFacts schema and has no global score", async () => {
    const p = await buildPassport({ manifest, network, siteUrl: "https://site.test/", capsules: [] });
    expect(validatePassport(p)).toEqual({ ok: true });
    expect(validatePassport({ ...p, skills: undefined }).ok).toBe(false);
    expect((p.evaluations as any).performanceScore).toBeUndefined();
    expect(p.skills.map((s: any) => s.id)).toEqual(["fabric_lead", "fabric_math"]);
  });
  it("scores per model and task from trusted capsules only", async () => {
    const tampered = { ...(await make("FAIL", "no")), result: { verdict: "PASS", reason: "edited" } };
    const capsules = [await make("PASS", good), await make("FAIL", "no idea"), await make("PASS", good, "m2"), await make("PASS", "a bearing"), tampered, await make("PASS", good, "m1", "https://x.test/other")];
    const p = await buildPassport({ manifest, network, siteUrl: "https://site.test/", capsules });
    expect(p.fabric.scores.map((s) => [s.model, s.task, s.passed, s.failed, s.score])).toEqual([["m1", "E2-lookup", 1, 1, 0.5], ["m2", "E2-lookup", 1, 0, 1]]);
    expect(p.fabric.excluded.map((e) => e.reason)).toEqual(["claims PASS, its own output re-grades FAIL", "changed after it was written", "another agent"]);
    expect(p.fabric.exams.map((e) => [e.id, e.version])).toEqual([["E2-lookup", 2]]); // only the exams the scores use, with their digest
    const busy = await buildPassport({ manifest, network, siteUrl: "https://site.test/", capsules: [await make("CANNOT CHECK", null)] });
    expect(busy.fabric.scores.map((s) => [s.cannot_check, s.score])).toEqual([[1, null]]); // counted as unchecked, not left out
    expect(p.fabric.exams[0].digest).toBe(await examDigest(EXAMS.find((e) => e.id === "E2-lookup")!));
  });
  it("counts a sealed run once and only for the published site and network", async () => {
    const valid = await make("PASS", good);
    const elsewhere = await make("PASS", good, "m1", "https://elsewhere.test/fabric_bench");
    const previous = await capsuleFromExamRun(exam, run("PASS", good), {
      network: { ...network, version: "previous" }, networkUrl: "https://site.test/fabric_bench", model: "m1",
    });
    const p = await buildPassport({ manifest, network, siteUrl: "https://site.test/",
      capsules: [valid, structuredClone(valid), elsewhere, previous, await make("FAIL", "wrong")] });
    expect(p.fabric.scores).toMatchObject([{ passed: 1, failed: 1, score: 0.5 }]);
    expect(p.fabric.excluded.map(e => e.reason)).toEqual(["duplicate capsule", "another site or path", "network digest does not match"]);
  });
  it("leaves out capsules of another version of an exam, unavailable runs included", async () => {
    const old = await Promise.all([make("PASS", good), make("CANNOT CHECK", null)].map(async (input) => {
      const c = await input;
      return sealCapsule({ ...c, check: { ...c.check, exam_digest: "sha256:" + "0".repeat(64) } as typeof c.check });
    }));
    const p = await buildPassport({ manifest, network, siteUrl: "https://site.test/", capsules: [...old, await make("PASS", good)] });
    expect(p.fabric.scores).toMatchObject([{ passed: 1, cannot_check: 0 }]);
    expect(p.fabric.excluded).toHaveLength(2);
  });
});
