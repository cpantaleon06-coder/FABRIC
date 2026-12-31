// The lifecycle end to end, on a scripted test runtime registered through the same contract.
import { EXAMS } from "@fabric/core";
import { describe, expect, it } from "vitest";
import { canonicalJson, sha256 } from "@fabric/core";
import { browserRuntime, examValidator, operationsFrom, executionCondition, generateSigningKey, referentialIntegrity, RuntimeRegistry, runLifecycle, signReceipt, verifyReceipt, verifyResult, type Oracle, type RuntimeAdapter } from "../src/index.ts";
import { SITE, siteFetch } from "./helpers.ts";

// A test runtime: it runs nothing, it replays a scripted outcome through the adapter contract.
function scripted(output: string | null, final: "COMPLETED" | "FAILED" = "COMPLETED", caps: any[] = [{ capability: "network.execute" }, { capability: "site.actions" }, { capability: "http.origin", restriction: "consent" }]): RuntimeAdapter {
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
const good = '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}';
const go = (adapter: RuntimeAdapter, extra: any = {}) => {
  const registry = new RuntimeRegistry();
  registry.register(adapter);
  return runLifecycle({ manifestUrl: SITE + "agent-manifest.json", input: exam.prompt, registry, runtimeId: adapter.inspect().id, initiatingOrigin: SITE, hooks: { credentials: { key: "sk-test-secret" } }, fetch: siteFetch(), validators: [examValidator(exam), referentialIntegrity, executionCondition("used-a-site-tool", (ev) => ev.some((e) => e.type === "operation" && String(e.data.target).startsWith("site-action:")), "a site tool was called")], ...extra });
};

describe("lifecycle", () => {
  it("names a partner call by the inspected URL, though the runtime's trace gives only a host", () => {
    const ends = [{ phase: "end", kind: "remote_call", peerOrigin: "partner.example.com", network: "belts", status: "ok" }];
    expect(operationsFrom(ends, null, ["https://other.example/x", "https://partner.example.com/belts"])[0].target).toBe("https://partner.example.com/belts");
    const spent = operationsFrom([{ phase: "end", kind: "model_call", status: "ok", usage: { prompt_tokens: 7, completion_tokens: 2 } }, { phase: "end", kind: "model_call", status: "ok", usage: null }], null);
    expect(spent.map((o: any) => [o.prompt_tokens, o.completion_tokens])).toEqual([[7, 2], [undefined, undefined]]);
    expect(operationsFrom(ends, null, [])[0].target).toBe("partner.example.com/belts"); // no inspected URL: kept as the trace says
  });

  it("keeps the result and the receipt when a source the runtime names is not a URL", async () => {
    const base = scripted(good);
    const odd: RuntimeAdapter = { ...base, async execute(p, input, hooks) {
      const raw = await base.execute(p, input, hooks);
      return { ...raw, operations: [...raw.operations, { id: "op-2", kind: "remote_agent", target: "partner.example.com/belts", outcome: "confirmed" }] };
    } };
    const run = await go(odd);
    expect(run.receipt).not.toBeNull();
    expect(run.result!.sources).toContainEqual({ uri: "partner.example.com/belts", origin: "unknown", declared_by: "runtime" });
  });
  it("lists a source the answer cites, inspected but never called verified", async () => {
    const math = EXAMS.find((e) => e.id === "E1-math")!;
    const run = await go(scripted(`188594812. See ${SITE}agent-manifest.json`), { input: math.prompt, validators: [examValidator(math), referentialIntegrity] });
    expect(run.verification!.status).toBe("DETERMINISTICALLY_VERIFIED");
    expect(run.verification!.provenance[0]).toMatchObject({ declared: true, inspected: true, independently_verified: false });
  });
  it("runs every stage under one execution id and verifies the receipt", async () => {
    const run = await go(scripted(good));
    expect(run.compatibility!.outcome).toBe("COMPATIBLE_WITH_RESTRICTIONS");
    expect(run.result!.status).toBe("COMPLETED");
    expect(new Set(run.log.events.map((e) => e.execution_id))).toEqual(new Set([run.execution_id]));
    const v = run.verification!;
    expect(v.path).toEqual(["RECEIVED", "STRUCTURALLY_VALID", "EXECUTION_VALIDATED", "PROVENANCE_CHECKED", "DETERMINISTICALLY_VERIFIED"]);
    expect(v.claims[0]).toMatchObject({ deterministic: "passed", independent: "not available", label: "PARTIALLY VERIFIED" });
    expect(v.stages.find((s) => s.stage === "independent")!.detail[0]).toContain("not performed");
    expect(v.provenance).toEqual([]); // this answer cites no source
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
  it("names an unknown runtime, and an unreadable manifest, as a failed run in the log", async () => {
    const registry = new RuntimeRegistry();
    const none = await runLifecycle({ manifestUrl: SITE + "agent-manifest.json", input: "hi", registry, runtimeId: "missing", initiatingOrigin: SITE, hooks: {}, fetch: siteFetch() });
    expect(none.errors[0]).toMatchObject({ code: "RUNTIME_INCOMPATIBLE" });
    expect(none.log.events.at(-1)!.data.status).toBe("FAILED");
    expect(none.result).toBeNull(); // nothing was inspected, so there is no result to bind
    const gone = await go(scripted(good), { fetch: siteFetch({}, [], ["agent-manifest.json"]) });
    expect(gone.log.events.at(-1)!.data.status).toBe("FAILED");
    expect(gone.errors.length).toBe(1);
  });

  it("refuses to run on an incompatible runtime, and still records a failed result and receipt", async () => {
    const run = await go(scripted(good, "COMPLETED", [{ capability: "network.execute" }, { capability: "site.actions" }]));
    expect(run.compatibility!.missing[0].capability).toBe("http.origin");
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors[0].code).toBe("RUNTIME_INCOMPATIBLE");
    expect(run.receipt!.outcome.status).toBe("FAILED");
  });
  it("counts a code oracle as verification, another model only as agreement, and keeps human review apart", async () => {
    const agent: Oracle = { id: "second-model", version: "1", type: "agent", methodology: "asks another model", examine: async () => ({ verdict: "confirms", evidence: [] }) };
    const code: Oracle = { id: "price-table", version: "1", type: "authoritative_source", methodology: "compares with the shop's price table", examine: async (r) => ({ verdict: JSON.parse(r.payload!.text).unit_price_cents === 4250 ? "confirms" : "refutes", evidence: ["PARTS[QK-12]"] }) };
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

// Adversarial cases: each one must end in a status that says what went wrong, never in a pass.
function adapterThat(run: (log: any) => Promise<{ status: any; output: string | null; operations?: any[] }>): RuntimeAdapter {
  const base = scripted(good);
  return { ...base, inspect: () => ({ ...base.inspect(), id: "adversary" }), async execute(_p, _i, { log }) { const r = await run(log); return { errors: [], operations: [], ...r }; } };
}
const priceTable = (verdict: "confirms" | "refutes" | "inconclusive", id = "price-table"): Oracle => ({ id, version: "1", type: "authoritative_source", methodology: "compares with a price table", examine: async () => ({ verdict, evidence: [] }) });

describe("origins", () => {
  it("the official runtime never runs another origin's network here, even one that lists allowed peers", async () => {
    const created: string[] = [];
    const adapter = browserRuntime({ version: "test", origin: "https://fabric.test/", createEngine: async (c) => { created.push(c.originUrl); return {}; }, fetch: siteFetch() });
    const run = await go(adapter, { initiatingOrigin: "https://fabric.test/" });
    expect(run.inspection!.allowed_peers.length).toBeGreaterThan(0);
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors.map((e) => e.description).join()).toMatch(/is another origin/);
    expect(created).toEqual([]); // no engine, so no foreign actions module in this page
    // The compatibility check says so before the run, with the same code as fabric-direct.
    expect([run.compatibility!.outcome, run.compatibility!.feasible, run.compatibility!.missing[0].capability]).toEqual(["INCOMPATIBLE", false, "network.execute"]);
    expect(run.errors[0].code).toBe("ORIGIN_BLOCKED");
  });
});

describe("adversarial", () => {
  it("a correct answer with forged evidence fails: the cited event is not in the log", async () => {
    const run = await go(scripted(good));
    const forged = { ...run.result!, evidence: [...run.result!.evidence, "sha256:" + "f".repeat(64)], sources: [{ uri: SITE + "agent-manifest.json", origin: new URL(SITE).origin, declared_by: "agent" as const }] };
    const v = await verifyResult({ result: forged, envelope: run.envelope!, events: run.log.events, validators: [examValidator(exam), referentialIntegrity], fetch: siteFetch() });
    expect(v.status).toBe("VERIFICATION_FAILED");
    expect(v.validations.find((x) => x.validator_id === "fabric.referential-integrity")!.result).toBe("FAIL");
    expect(v.provenance[0]).toMatchObject({ declared: true, retrieved_by_runtime: false, independently_verified: false }); // cited, never used by the runtime
  });

  it("an artifact that changes after inspection is not run", async () => {
    let reads = 0;
    const base = siteFetch();
    const changing: typeof fetch = async (input, init) => (String(input).endsWith("site-actions.js") && reads++ > 0 ? new Response("export function registerActions() {}") : base(input, init));
    let started = false;
    const adapter = browserRuntime({ version: "test", origin: SITE, createEngine: async () => { started = true; return {}; }, fetch: changing });
    const run = await go(adapter, { fetch: changing });
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors.map((e) => e.code)).toContain("ARTIFACT_CHANGED");
    expect(started).toBe(false);
  });

  it("an artifact that changes while the official runtime runs fails the run", async () => {
    let reads = 0;
    const base = siteFetch();
    const changing: typeof fetch = async (input, init) => (String(input).endsWith("site-actions.js") && reads++ >= 2 ? new Response("export function registerActions() {}") : base(input, init));
    const engine = { loadTop: async () => {}, runTurn: async () => ({ text: good }), trace: { events: [] } };
    const run = await go(browserRuntime({ version: "test", origin: SITE, createEngine: async () => engine, fetch: changing }), { fetch: changing });
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors.map((e) => e.description).join()).toMatch(/changed during the run: actions module/);
    expect(run.result!.payload!.text).toBe(good); // kept as evidence, not trusted
  });

  it("a runtime that reports COMPLETED without finishing is caught by the log", async () => {
    const unfinished = adapterThat(async (log) => { await log.append("state", "adversary", { status: "RUNNING" }); return { status: "COMPLETED", output: good }; });
    const a = await go(unfinished);
    expect(a.result!.status).toBe("OUTCOME_UNKNOWN");
    expect(a.errors.map((e) => `${e.code}: ${e.description}`).join()).toMatch(/INTEGRITY_MISMATCH: the runtime reported COMPLETED but its log ends in RUNNING/);
    expect(a.verification!.claims.every((c) => c.label !== "VERIFIED")).toBe(true);
    const lie = await verifyResult({ result: { ...a.result!, status: "COMPLETED" }, envelope: a.envelope!, events: a.log.events.filter((e) => !(e.type === "state" && e.data.status === "OUTCOME_UNKNOWN")) });
    expect(lie.stages.find((s) => s.stage === "execution")!.detail.join()).toMatch(/log ends in RUNNING/);
    const pending = adapterThat(async (log) => {
      await log.append("state", "adversary", { status: "RUNNING" });
      await log.append("operation", "adversary", { id: "op-1", kind: "site_action", target: "site-action:lookup_part", effect: "read", outcome: "pending" });
      await log.append("state", "adversary", { status: "COMPLETED" });
      return { status: "COMPLETED", output: good };
    });
    expect((await go(pending)).verification!.stages.find((s) => s.stage === "execution")!.detail.join()).toMatch(/operation never finished/);
  });

  it("an operation whose connection dropped leaves the outcome unknown, never verified", async () => {
    const dropped = adapterThat(async (log) => {
      await log.append("state", "adversary", { status: "RUNNING" });
      await log.append("operation", "adversary", { id: "op-1", kind: "remote_agent", target: "https://partner.test/n", effect: "write", outcome: "unknown" });
      await log.append("state", "adversary", { status: "OUTCOME_UNKNOWN" });
      return { status: "OUTCOME_UNKNOWN", output: null };
    });
    const run = await go(dropped);
    expect(run.result!.status).toBe("OUTCOME_UNKNOWN");
    expect(run.receipt!.uncertain).toContain("the execution's outcome is unknown");
    expect(run.verification!.claims.every((c) => c.label !== "VERIFIED")).toBe(true);
    expect((await verifyReceipt(run.receipt)).valid).toBe(true);
  });

  it("an independent verifier that contradicts the agent fails the claim", async () => {
    const v = (await go(scripted(good), { oracles: [priceTable("refutes")] })).verification!;
    expect(v.status).toBe("VERIFICATION_FAILED");
    expect(v.claims[0]).toMatchObject({ independent: "refuted", label: "FAILED" });
    expect(v.stages.find((s) => s.stage === "independent")!.ok).toBe(false);
  });

  it("two independent verifiers that disagree leave the claim inconclusive, for a person to decide", async () => {
    const v = (await go(scripted(good), { oracles: [priceTable("confirms"), priceTable("refutes", "registry")] })).verification!;
    expect(v.claims[0]).toMatchObject({ independent: "contested", label: "INCONCLUSIVE" });
    expect(v.status).toBe("INCONCLUSIVE");
    expect(v.stages.find((s) => s.stage === "independent")!.ok).toBeNull();
  });

  it("validators that cannot decide do not make a passed deterministic stage, in the report or the receipt", async () => {
    const undecided = { id: "undecided", version: "1", run: () => ({ pass: null, reason: "cannot tell" }) };
    const run = await go(scripted(good), { validators: [undecided] });
    const det = run.verification!.stages.find((s) => s.stage === "deterministic")!;
    expect([det.ran, det.ok]).toEqual([true, null]);
    expect(run.verification!.status).toBe("VERIFICATION_UNAVAILABLE");
    expect(run.receipt!.verification.passed).not.toContain("deterministic");
    const mixed = await go(scripted(good), { validators: [examValidator(exam), undecided] });
    expect(mixed.verification!.stages.find((s) => s.stage === "deterministic")!.ok).toBeNull();
    expect(mixed.verification!.status).toBe("PARTIALLY_VERIFIED"); // one check passed, one could not decide
  });

  it("an inconclusive verifier is not reported as a passed stage", async () => {
    const v = (await go(scripted(good), { oracles: [priceTable("inconclusive")] })).verification!;
    expect(v.status).toBe("INCONCLUSIVE");
    const stage = v.stages.find((s) => s.stage === "independent")!;
    expect(stage.ok).toBeNull();
    expect(stage.detail.join()).toMatch(/claim .*: inconclusive/);
  });
});

describe("signed receipts", () => {
  // An attacker who edits a receipt can recompute its hash; only a signature stops that.
  const forge = async (r: any) => { const f = JSON.parse(JSON.stringify(r)); f.verification.status = "INDEPENDENTLY_VERIFIED"; const { receipt_hash: _h, signature: _s, ...body } = f; f.receipt_hash = await sha256(canonicalJson(body)); return f; };

  it("an edited receipt with a recomputed hash passes unsigned, and fails once signed", async () => {
    const run = await go(scripted(good));
    expect((await verifyReceipt(await forge(run.receipt))).valid).toBe(true); // the limit of hashes alone
    const keys = await generateSigningKey();
    const signed = await signReceipt(run.receipt!, keys);
    const ok = await verifyReceipt(JSON.parse(JSON.stringify(signed)));
    expect(ok.valid).toBe(true);
    expect(ok.signer).toMatchObject({ key_id: signed.signature!.key_id, trusted: null });
    const forged = await verifyReceipt(await forge(signed));
    expect(forged.valid).toBe(false);
    expect(forged.problems).toContain("the signature is not valid");
  });

  it("reports a malformed signature as a problem instead of failing the check", async () => {
    const run = await go(scripted(good));
    for (const signature of [{ algorithm: "ECDSA-P256-SHA256", key_id: "x", value: "!!", public_key: { kty: "EC", crv: "P-256", x: "a", y: "b" } }, { algorithm: "RSA", key_id: "x", value: "" }, { algorithm: "ECDSA-P256-SHA256", key_id: "x", value: "" }]) {
      const r = await verifyReceipt({ ...run.receipt, signature });
      expect(r.valid).toBe(false);
      expect(r.signer).toBeNull();
    }
  });

  it("names the signer's key, says whether you trust it, and refuses a swapped key", async () => {
    const run = await go(scripted(good));
    const mine = await generateSigningKey();
    const other = await generateSigningKey();
    const signed = await signReceipt(run.receipt!, mine);
    const id = signed.signature!.key_id;
    expect((await verifyReceipt(signed, { trustedKeys: [id] })).signer!.trusted).toBe(true);
    expect((await verifyReceipt(await signReceipt(run.receipt!, other), { trustedKeys: [id] })).signer!.trusted).toBe(false);
    const edited = await verifyReceipt({ ...signed, issued_at: "2020-01-01T00:00:00.000Z" }, { trustedKeys: [id] });
    expect(edited.valid).toBe(false);
    expect(edited.signer).toBeNull(); // the key signed another content
    expect(edited.notes.join(" ")).not.toContain("a key you trust");
    const swapped = { ...signed, signature: { ...signed.signature!, public_key: (await signReceipt(run.receipt!, other)).signature!.public_key } };
    expect((await verifyReceipt(swapped)).problems).toContain("the key id does not match the public key");
    const relabelled = { ...swapped, signature: { ...swapped.signature, key_id: (await signReceipt(run.receipt!, other)).signature!.key_id } };
    expect((await verifyReceipt(relabelled)).problems).toContain("the signature is not valid");
  });
});
