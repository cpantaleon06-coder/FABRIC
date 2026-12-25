// Runs the official runtime in Node against a scripted router: no key, no network.
import { describe, expect, it } from "vitest";
import { EXAMS, regrade, verifyCapsule } from "@fabric/core";
import { capsuleForRun, runExam, setUpstreamFetch } from "../src/harness.ts";

const ROUTER = "https://router.test/v1";
const KEY = "sk-test-not-a-real-key";
const sse = (chunks: unknown[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });

const seen: { url: string; auth: string | null; body: any }[] = [];

// First call: ask for the part. Second call (after the tool result): answer from it.
setUpstreamFetch(async (input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  const auth = new Headers(init?.headers).get("Authorization");
  if (url.endsWith("/models")) return Response.json({ data: [{ id: "scripted" }] });
  const body = JSON.parse(init.body);
  seen.push({ url, auth, body });
  const toolMsg = body.messages.find((m: any) => m.role === "tool");
  const usage = { prompt_tokens: 100, completion_tokens: 10 };
  if (!toolMsg) {
    const name = body.tools.map((t: any) => t.function.name).find((n: string) => n.includes("lookup_part"));
    return sse([
      { model: "scripted", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name, arguments: '{"sku":"QK-12"}' } }] }, finish_reason: null }] },
      { model: "scripted", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage },
    ]);
  }
  const part = JSON.parse(toolMsg.content);
  const text = JSON.stringify(part).includes("Brannock") ? "QK-12 costs 42.50 euros and is supplied by Brannock & Vale." : "unknown";
  return sse([{ model: "scripted", choices: [{ index: 0, delta: { content: text }, finish_reason: "stop" }], usage }]);
});

describe("harness on the official runtime", () => {
  it("runs the network, calls the site action and grades the answer", async () => {
    const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
    const rec = await runExam({ id: "scripted", baseUrl: ROUTER, model: "scripted", key: KEY }, exam, 1, {
      scripted: { input_per_mtok_usd: 1, output_per_mtok_usd: 2 },
    });
    expect(rec.error).toBeNull();
    expect(rec.verdict).toBe("PASS");
    expect(rec.tool_calls.some((t) => t.includes("lookup_part"))).toBe(true);
    expect(rec.model_calls).toBe(2);
    expect(rec.prompt_tokens).toBe(200);
    expect(rec.cost_usd).toBeCloseTo((200 * 1 + 20 * 2) / 1e6);
    // The key goes only to the router, and the request asks for usage.
    expect(seen.every((s) => s.url.startsWith(ROUTER) && s.auth === `Bearer ${KEY}`)).toBe(true);
    expect(seen[0].body.stream_options).toEqual({ include_usage: true });
    // The published instructions reach the model.
    expect(JSON.stringify(seen[0].body.messages)).toContain("Kestrel Parts");
    // The run leaves a sealed capsule whose own output re-grades to the same verdict.
    const setup = { id: "scripted", baseUrl: ROUTER, model: "scripted", key: KEY };
    const capsule = await capsuleForRun(rec, exam, setup);
    expect(await verifyCapsule(capsule)).toMatchObject({ ok: true, intact: true });
    expect(await regrade(capsule)).toMatchObject({ verdict: "PASS" });
    expect(capsule.check).toMatchObject({ kind: "exam", exam_id: "E2-lookup", network_url: "http://127.0.0.1:4173/fabric_bench" });
    expect(capsule.setup).toMatchObject({ model: "scripted", provider: "router.test" });
    expect(JSON.stringify(capsule)).not.toContain(KEY);
  });
});
