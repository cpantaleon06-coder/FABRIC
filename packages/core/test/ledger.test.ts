import { describe, expect, it } from "vitest";
import { EXAMS, capsuleFromExamRun, familyTree, ledgerTotals, type Capsule, type ExamRun } from "../src/index.ts";

const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
const network = { tools: [{ name: "lead", tools: ["website_lookup_part"] }] };
const run = (verdict: ExamRun["verdict"], at: string): ExamRun => ({
  exam: exam.id, started_at: at, duration_ms: 1, verdict, reason: "r", answer: "a", error: null,
  model_calls: 1, resp_models: ["m"], prompt_tokens: 100, completion_tokens: 10, tool_calls: [], trace_errors: [],
});
const capsule = (model: string, verdict: ExamRun["verdict"], at: string, extra: { parent?: string; costUsd?: number | null; net?: unknown } = {}) =>
  capsuleFromExamRun(exam, run(verdict, at), { network: extra.net ?? network, networkUrl: "https://s.test/n", model, parent: extra.parent, costUsd: extra.costUsd });

describe("the ledger", () => {
  it("reads a family tree from parents and says how each run differs", async () => {
    const author = await capsule("model-a", "PASS", "2026-12-25T10:00:00.000Z", { costUsd: 0.002 });
    const mine = await capsule("model-b", "FAIL", "2026-12-25T11:00:00.000Z", { parent: author.digest });
    const repair = await capsule("model-b", "PASS", "2026-12-25T12:00:00.000Z", { parent: mine.digest, net: { ...network, max_steps: 3 } });
    const stranger = await capsule("model-c", "PASS", "2026-12-25T09:00:00.000Z", { parent: "sha256:" + "1".repeat(64) });
    const roots = familyTree([repair, mine, stranger, author, author]);
    expect(roots.map((r) => r.capsule.digest).sort()).toEqual([stranger.digest, author.digest].sort());
    const top = roots.find((r) => r.capsule.digest === author.digest)!;
    expect(roots.find((r) => r.capsule.digest === stranger.digest)!.missingParent).toBe(stranger.parent);
    expect(top.missingParent).toBeUndefined();
    const [m] = top.children;
    expect(m.capsule.digest).toBe(mine.digest);
    expect(m.link).toMatchObject({ sameModel: false, sameNetwork: true, agree: false });
    expect(m.children[0].link).toMatchObject({ sameModel: true, sameNetwork: false, agree: false });
    expect(ledgerTotals([repair, mine, stranger, author, author])).toEqual({
      capsules: 4, families: 2, usd: 0.002, priced: 1, unpriced: 3, prompt_tokens: 400, completion_tokens: 40,
    });
  });

  it("keeps changed capsules that name each other as parents, without looping", async () => {
    const a = await capsule("m", "PASS", "2026-12-25T10:00:00.000Z");
    const b = await capsule("m", "PASS", "2026-12-25T11:00:00.000Z");
    const loopA = { ...a, parent: b.digest } as Capsule;
    const loopB = { ...b, parent: a.digest } as Capsule;
    const roots = familyTree([loopA, loopB]);
    const count = (ns: typeof roots): number => ns.reduce((n, x) => n + 1 + count(x.children), 0);
    expect(count(roots)).toBe(2);
    expect(roots.some((r) => r.missingParent)).toBe(true);
  });
});
