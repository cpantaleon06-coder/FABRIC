// The lifecycle end to end, on a scripted test runtime registered through the same contract.
import { EXAMS } from "@fabric/core";
import { describe, expect, it } from "vitest";
import { browserRuntime, examValidator, executionCondition, referentialIntegrity, RuntimeRegistry, runLifecycle, verifyReceipt, verifyResult, type Oracle, type RuntimeAdapter } from "../src/index.ts";
import { SITE, siteFetch } from "./helpers.ts";

// A test runtime: it runs nothing, it replays a scripted outcome through the adapter contract.
function scripted(output: string | null, final: "COMPLETED" | "FAILED" = "COMPLETED", caps: any[] = [{ capability: "browser.execute" }, { capability: "http.origin", restriction: "consent" }]): RuntimeAdapter {
  const info = { id: "scripted", version: "1", formats: ["open-agentic-web/network+json"], protocols: [], capabilities: caps, restrictions: { environment: [], resources: [], network: [] }, features: { validation: true, execution: true, cancellation: false, resume: false } };
  return {
    inspect: () => info, getCapabilities: () => caps, validate: () => ({ ok: true, errors: [], warnings: [] }),
    prepare: async (envelope, inspection) => ({ envelope, inspection, network: envelope.network.name }),
    async execute(_p, _input, { log }) {
      await log.append("state", "scripted", { status: "RUNNING" });
      await log.append("operation", "scripted", { id: "op-1", kind: "site_action", target: "site-action:lookup_part", effect: "read", outcome: "confirmed" });
      await log.append("state", "scripted", { status: final });
      return { status: final, output, errors: [], operations: [{ id: "op-1", kind: "site_action", target: "site-action:lookup_part", outcome: "confirmed" }] };
    },
    cancel: () => ({ supported: false }), getExecutionStatus: () => final, health: async () => ({ ok: true, detail: "" }),
  };
}
const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
const good = "QK-12 costs 42.50 euros, supplied by Brannock & Vale. See https://site.test/agent-manifest.json";
const go = (adapter: RuntimeAdapter, extra: any = {}) => {
  const registry = new RuntimeRegistry();
  registry.register(adapter);
  return runLifecycle({ manifestUrl: SITE + "agent-manifest.json", input: exam.prompt, registry, runtimeId: adapter.inspect().id, initiatingOrigin: SITE, hooks: { credentials: { key: "sk-test-secret" } }, fetch: siteFetch(), validators: [examValidator(exam), referentialIntegrity, executionCondition("used-a-site-tool", (ev) => ev.some((e) => e.type === "operation" && String(e.data.target).startsWith("site-action:")), "a site tool was called")], ...extra });
};

describe("lifecycle", () => {
  it("runs every stage under one execution id and verifies the receipt", async () => {
    const run = await go(scripted(good));
    expect(run.compatibility!.outcome).toBe("COMPATIBLE_WITH_RESTRICTIONS");
    expect(run.result!.status).toBe("COMPLETED");
    expect(new Set(run.log.events.map((e) => e.execution_id))).toEqual(new Set([run.execution_id]));
    const v = run.verification!;
    expect(v.path).toEqual(["RECEIVED", "STRUCTURALLY_VALID", "EXECUTION_VALIDATED", "PROVENANCE_CHECKED", "DETERMINISTICALLY_VERIFIED"]);
    expect(v.claims[0]).toMatchObject({ deterministic: "passed", independent: "not available", label: "PARTIALLY VERIFIED" });
    expect(v.stages.find((s) => s.stage === "independent")!.detail[0]).toContain("not performed");
    expect(v.provenance[0]).toMatchObject({ declared: true, inspected: true, independently_verified: false });
    const check = await verifyReceipt(JSON.parse(JSON.stringify(run.receipt)));
    expect(check.valid).toBe(true);
    expect(check.notes.join(" ")).toMatch(/does not show that the result is true.*Unsigned/);
    expect(JSON.stringify(run.receipt)).not.toContain("sk-test-secret");
  });
  it("fails the claim when fixed code disagrees, and keeps the evidence", async () => {
    const run = await go(scripted("QK-12 is a bearing."));
    expect(run.verification!.status).toBe("VERIFICATION_FAILED");
    expect(run.verification!.claims[0].label).toBe("FAILED");
    expect(run.receipt!.verification.failed).toContain("deterministic");
    expect((await verifyReceipt(run.receipt)).valid).toBe(true); // the record is sound; the result is not
  });
  it("refuses to run on an incompatible runtime, and still records a failed result and receipt", async () => {
    const run = await go(scripted(good, "COMPLETED", [{ capability: "browser.execute" }]));
    expect(run.compatibility!.missing[0].capability).toBe("http.origin");
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors[0].code).toBe("RUNTIME_INCOMPATIBLE");
    expect(run.receipt!.outcome.status).toBe("FAILED");
  });
  it("counts a code oracle as verification, another model only as agreement, and keeps human review apart", async () => {
    const agent: Oracle = { id: "second-model", version: "1", type: "agent", methodology: "asks another model", examine: async () => ({ verdict: "confirms", evidence: [] }) };
    const code: Oracle = { id: "price-table", version: "1", type: "authoritative_source", methodology: "compares with the shop's price table", examine: async (r) => ({ verdict: r.payload!.text.includes("42.50") ? "confirms" : "refutes", evidence: ["PARTS[QK-12]"] }) };
    const onlyAgent = await go(scripted(good), { oracles: [agent] });
    expect(onlyAgent.verification!.claims[0].independent).toBe("agreement only");
    expect(onlyAgent.verification!.status).toBe("DETERMINISTICALLY_VERIFIED");
    const both = await go(scripted(good), { oracles: [agent, code], review: { decision: "APPROVED", reviewer: "ana", at: new Date().toISOString(), justification: "checked the table" } });
    expect(both.verification!.claims[0].label).toBe("VERIFIED");
    expect(both.verification!.status).toBe("HUMAN_APPROVED");
    expect(both.verification!.technical_status).toBe("INDEPENDENTLY_VERIFIED");
  });
});

describe("tampering", () => {
  it("receipt verification finds edited, missing and reordered events, and status or payload lies", async () => {
    const run = await go(scripted(good));
    const copy = () => JSON.parse(JSON.stringify(run.receipt));
    const edited = copy(); edited.events[3].data.target = "site-action:get_customer";
    expect((await verifyReceipt(edited)).problems.join()).toMatch(/hash does not match/);
    const missing = copy(); missing.events.splice(2, 1);
    expect((await verifyReceipt(missing)).problems.join()).toMatch(/missing or out of order/);
    const status = copy(); status.outcome.status = "FAILED";
    expect((await verifyReceipt(status)).problems.join()).toMatch(/inconsistent status/);
    const payload = copy(); payload.result.payload.text = "QK-12 costs 1 euro";
    expect((await verifyReceipt(payload)).problems.join()).toMatch(/payload does not match/);
    expect((await verifyReceipt({ hello: 1 })).valid).toBe(false);
    const torn = JSON.parse(JSON.stringify(run.receipt));
    delete torn.executed;
    expect((await verifyReceipt(torn)).problems).toEqual(["not a fabric.receipt/1 document"]); // reported, not thrown
  });
  it("execution validation rejects a result whose runtime or status does not match the log", async () => {
    const run = await go(scripted(good));
    const lie = { ...run.result!, status: "FAILED" };
    const v = await verifyResult({ result: lie, envelope: run.envelope!, events: run.log.events });
    expect(v.path).toEqual(["RECEIVED", "STRUCTURALLY_VALID", "VERIFICATION_FAILED"]);
    expect(v.stages.find((s) => s.stage === "deterministic")!.ran).toBe(false);
    const broken = await verifyResult({ result: { nope: true }, envelope: run.envelope!, events: run.log.events });
    expect(broken.stages[0].ok).toBe(false);
  });
});

describe("browser runtime", () => {
  it("a turn that outlives the timeout is OUTCOME_UNKNOWN, and its later failure does not break the run", async () => {
    const slow = { loadTop: async () => {}, runTurn: () => new Promise((_, no) => setTimeout(() => no(new Error("late failure")), 30)), trace: { events: [] } };
    const adapter = browserRuntime({ version: "test", origin: SITE, createEngine: async () => slow, fetch: siteFetch() });
    const run = await go(adapter, { timeoutMs: 5 });
    expect(run.result!.status).toBe("OUTCOME_UNKNOWN");
    expect(run.errors.map((e) => e.code)).toContain("TIMEOUT");
    await new Promise((ok) => setTimeout(ok, 50)); // the late rejection lands inside this test, so Vitest would report it if unhandled
  });
});
