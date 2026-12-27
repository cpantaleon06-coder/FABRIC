// fabric-direct, Fabric's own engine, on the site's real files with a scripted model provider.
import { EXAMS } from "@fabric/core";
import { describe, expect, it } from "vitest";
import { directRuntime, examValidator, referentialIntegrity, RuntimeRegistry, runLifecycle, verifyReceipt } from "../src/index.ts";
import { readPublic, SITE, siteFetch } from "./helpers.ts";

const KEY = "sk-direct-test-key";
const ROUTER = "https://router.test/v1";
type Seen = { body: any; auth: string; url: string };
const call = (name: string, args: object, id = "c1") => ({ content: null, tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
const lastTool = (body: any) => [...body.messages].reverse().find((m: any) => m.role === "tool")?.content ?? "";

// The site's files at SITE, and a model provider that answers from `script`.
function world(script: (body: any) => any, o: { over?: Record<string, string>; seen?: Seen[]; hang?: boolean } = {}): typeof fetch {
  const site = siteFetch(o.over ?? {});
  return (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith(ROUTER)) return site(input, init);
    o.seen?.push({ body: JSON.parse(init.body), auth: init.headers.Authorization, url });
    if (o.hang) return new Promise((_, no) => init.signal.addEventListener("abort", () => no(new Error("aborted"))));
    return Response.json({ choices: [{ message: script(JSON.parse(init.body)) }] });
  }) as typeof fetch;
}
const go = (f: typeof fetch, exam = EXAMS.find((e) => e.id === "E2-lookup")!, extra: any = {}) => {
  const registry = new RuntimeRegistry();
  registry.register(directRuntime({ origin: SITE, fetch: f, modelFetch: f }));
  return runLifecycle({ manifestUrl: SITE + "agent-manifest.json", network: "fabric_desk", input: exam.prompt, registry, runtimeId: "fabric-direct", initiatingOrigin: SITE, hooks: { credentials: { key: KEY, router: ROUTER, model: "scripted" } }, fetch: f, validators: [examValidator(exam), referentialIntegrity], ...extra });
};

describe("fabric-direct", () => {
  it("refuses the network that calls a partner, and accepts the one that does not", async () => {
    const f = world(() => ({ content: "unused" }));
    const partner = await go(f, undefined, { network: "fabric_bench" });
    expect(partner.compatibility!.outcome).toBe("INCOMPATIBLE");
    expect(partner.compatibility!.missing.map((m) => m.capability)).toEqual(["http.origin"]);
    expect(partner.errors[0].code).toBe("RUNTIME_INCOMPATIBLE");
    const desk = await go(f);
    expect(desk.compatibility!.outcome).toBe("COMPATIBLE_WITH_RESTRICTIONS");
  });

  it("runs the lead, a site action and the exam's fixed grading, and keeps the key with the provider", async () => {
    const seen: Seen[] = [];
    const f = world((b) => (b.messages.at(-1).role === "user" ? call("website_lookup_part", { sku: "QK-12" }) : { content: `From the shop: ${lastTool(b)}. QK-12 costs 42.50 euros, supplied by Brannock & Vale.` }), { seen });
    const run = await go(f);
    expect(run.result!.status).toBe("COMPLETED");
    expect(run.verification!.status).toBe("DETERMINISTICALLY_VERIFIED");
    expect(run.result!.provenance.operations.map((o: any) => o.target)).toContain("site-action:lookup_part");
    expect(seen[0].body.messages[0].content).toContain("You are the assistant of Kestrel Parts");
    expect(seen[0].body.tools.map((t: any) => t.function.name)).not.toContain("http://localhost:4174/ostrava_belts");
    expect(lastTool(seen[1].body)).toContain("Brannock"); // the action really ran on the site's data
    expect(seen.every((s) => s.auth === `Bearer ${KEY}`)).toBe(true);
    expect((await verifyReceipt(run.receipt)).valid).toBe(true);
    expect(JSON.stringify(run.receipt)).not.toContain(KEY);
  });

  it("runs an agent as a tool of another agent", async () => {
    const seen: Seen[] = [];
    const f = world((b) => {
      const who = b.messages[0].content.startsWith("You do arithmetic") ? "math" : "lead";
      const last = b.messages.at(-1);
      if (who === "lead") return last.role === "user" ? call("fabric_math", { request: "add 2 and 3" }) : { content: `The total is ${last.content}.` };
      return last.role === "user" ? call("website_calculate", { operation: "add", a: 2, b: 3 }) : { content: String(JSON.parse(last.content).result) };
    }, { seen });
    const run = await go(f);
    expect(run.result!.payload!.text).toBe("The total is 5.");
    expect(seen.find((s) => s.body.messages[1].content === "add 2 and 3")).toBeTruthy();
  });

  it("does not run an actions module that differs from the inspected bytes", async () => {
    const seen: Seen[] = [];
    let reads = 0;
    const base = world(() => ({ content: "x" }), { seen });
    const f = (async (input: any, init?: any) => (String(input).endsWith("site-actions.js") && reads++ > 0 ? new Response(readPublic("site-actions.js") + "\n// changed") : base(input, init))) as typeof fetch;
    const run = await go(f);
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors.map((e) => e.code)).toContain("ARTIFACT_CHANGED");
    expect(seen.length).toBe(0); // no model was called
  });

  it("aborts the model call in flight at the timeout", async () => {
    const run = await go(world(() => ({}), { hang: true }), undefined, { timeoutMs: 20 });
    expect(run.result!.status).toBe("CANCELLED");
    expect(run.errors.map((e) => e.code)).toContain("TIMEOUT");
  });

  it("stops an agent that never answers at its step limit", async () => {
    const run = await go(world(() => call("website_lookup_part", { sku: "QK-12" })));
    expect(run.result!.status).toBe("FAILED");
    expect(run.errors.map((e) => e.code)).toContain("BUDGET_EXCEEDED");
  });
});
