import { describe, expect, it } from "vitest";
import { agentFingerprint, canonicalJson, validateCapsule } from "../src/index.ts";

const capsule = () => ({
  capsule_version: 1,
  id: "cap-1",
  created_at: "2026-12-25T10:00:00Z",
  author: { agent: "claude-code" },
  claim: "The network answers the part price from the shop data.",
  output: { text: "QK-12 costs 42.50 and is supplied by Brannock & Vale." },
  evidence: [{ kind: "log", ref: "bench/results/run.jsonl#3" }],
  check: { kind: "exam", exam_id: "E2-lookup", network_url: "https://fabric.example/fabric_bench" },
  setup: { model: "gemini-3.6-flash", tools: ["website_lookup_part"], limits: { max_steps: 12 }, agent_fingerprint: "sha256:" + "a".repeat(64) },
  cost: { usd: null, prompt_tokens: 1849, completion_tokens: 108 },
  result: { verdict: "PASS", reason: "price and supplier found" },
});

describe("validateCapsule", () => {
  it("accepts a complete capsule", () => {
    expect(validateCapsule(capsule())).toMatchObject({ ok: true });
  });
  it("accepts a command check, which the web app cannot run", () => {
    expect(validateCapsule({ ...capsule(), check: { kind: "command", command: "pnpm test", expect_exit_code: 0 } }).ok).toBe(true);
  });
  it("rejects unknown fields, bad verdicts, bad dates and bad hashes", () => {
    const bad = (patch: object) => validateCapsule({ ...capsule(), ...patch });
    expect(bad({ extra: 1 }).ok).toBe(false);
    expect(bad({ result: { verdict: "LGTM", reason: "" } }).ok).toBe(false);
    expect(bad({ created_at: "yesterday" }).ok).toBe(false);
    expect(bad({ setup: { ...capsule().setup, agent_fingerprint: "abc" } }).ok).toBe(false);
    expect(bad({ check: { kind: "exam", exam_id: "E2" } }).ok).toBe(false);
  });
  it("names the failing field", () => {
    const r = validateCapsule({ ...capsule(), claim: "" });
    expect(r.ok === false && r.errors.join(" ")).toContain("/claim");
  });
});

describe("agentFingerprint", () => {
  const setup = { network: { tools: [{ name: "a" }] }, model: "m", tools: ["x", "y"], limits: { max_steps: 12 } };
  it("ignores key and tool order", async () => {
    const a = await agentFingerprint(setup);
    const b = await agentFingerprint({ limits: { max_steps: 12 }, tools: ["y", "x"], model: "m", network: { tools: [{ name: "a" }] } });
    expect(a).toBe(b);
    expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it("changes with the model or the limits", async () => {
    const a = await agentFingerprint(setup);
    expect(await agentFingerprint({ ...setup, model: "n" })).not.toBe(a);
    expect(await agentFingerprint({ ...setup, limits: { max_steps: 13 } })).not.toBe(a);
  });
  it("canonical JSON sorts nested keys", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })).toBe('{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}');
  });
});
