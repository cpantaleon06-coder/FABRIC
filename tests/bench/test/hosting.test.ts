import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { EXAMS } from "@fabric/core";
import { validatePassport } from "../../../packages/core/src/passport.ts";
// @ts-ignore: plain JavaScript module without types
import service from "../../../apps/web/model-service.js";
// @ts-ignore: plain JavaScript module without types
import { prepare, siteOrigin } from "../../../scripts/site/host-sites.mjs";

const dir = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const site = { web: "https://main.test", partner: "https://partner.test", dist: dir("apps/web/public"), partnerDir: dir("apps/partner") };

it("puts the hosted addresses in the public files, and scores nothing that ran on another network", async () => {
  const out = path.join(mkdtempSync(path.join(os.tmpdir(), "fabric-host-")), "hosting");
  const old = path.join(path.dirname(out), "old.capsule.json");
  writeFileSync(old, JSON.stringify({ setup: { network_digest: "sha256:other" } }));
  const r = await prepare({ ...site, out, capsules: [old] });
  const read = (f: string) => readFileSync(path.join(out, f), "utf8");
  expect(JSON.parse(read("web/agent-manifest.json")).allowed_peers).toEqual(["https://partner.test"]);
  expect(JSON.parse(read("web/agent-manifest.json")).llm_router).toEqual({ base_url: "https://main.test/api/v1", publisher_funded: true, mock: false, byok_router: "https://generativelanguage.googleapis.com/v1beta/openai" });
  expect(JSON.parse(read("web/_routes.json")).include).toEqual(["/api/*"]);
  expect(read("partner/agent-manifest.json")).not.toContain("publisher_funded");
  expect(read("web/fabric_bench.network.json")).toContain("https://partner.test/ostrava_belts");
  const passport = JSON.parse(read("web/agent-facts.json"));
  expect(validatePassport(passport)).toEqual({ ok: true });
  expect([passport.provider.url, passport.fabric.scores, r.skipped]).toEqual(["https://main.test/", [], 1]);
  expect(read("web/_headers")).toMatch(/\/fabric_desk\.network\.json\n {2}Access-Control-Allow-Origin: \*/);
  expect(read("partner/_headers")).toMatch(/\/ostrava_belts\.network\.json\n[^]*sandbox-worker\.js\n {2}Content-Security-Policy/);
  expect(read("partner/_headers")).not.toMatch(/X-Frame-Options|bridge/);
});

it("scores a run made on the prepared network", async () => {
  const out = path.join(mkdtempSync(path.join(os.tmpdir(), "fabric-host-")), "hosting");
  await prepare({ ...site, out });
  process.env.FABRIC_SITE_DIR = path.join(out, "web");
  process.env.FABRIC_SITE_URL = site.web;
  const { capsuleForRun } = await import("../src/harness.ts"); // reads the folder when it loads
  const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
  const run = { exam: exam.id, started_at: "2026-12-28T10:00:00.000Z", duration_ms: 1, verdict: "PASS" as const, reason: "price and supplier found", answer: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}', error: null, model_calls: 2, resp_models: ["scripted"], prompt_tokens: 1, completion_tokens: 1, tool_calls: ["website_lookup_part"], trace_errors: [] };
  const setup = { id: "scripted", baseUrl: "https://router.test/v1", model: "scripted", key: "sk-test-not-a-real-key" };
  const file = path.join(path.dirname(out), "new.capsule.json");
  writeFileSync(file, JSON.stringify(await capsuleForRun({ ...run, model_id: "scripted", model: "scripted", repeat: 1, cost_usd: null }, exam, setup)));
  const r = await prepare({ ...site, out, capsules: [file] });
  const { scores } = JSON.parse(readFileSync(path.join(out, "web/agent-facts.json"), "utf8")).fabric;
  expect([r.used, scores.length, scores[0]?.passed]).toEqual([1, 1, 1]);
});

it("runs an exam on the prepared site with no key, through the site's own model service", async () => {
  const { EXAMS: exams } = await import("@fabric/core");
  const { runExam, setUpstreamFetch, siteSetup } = await import("../src/harness.ts"); // on the folder the test above prepared
  vi.stubGlobal("caches", { default: { match: async () => undefined, put: async () => {} } });
  const sse = (delta: object) => new Response(`data: ${JSON.stringify({ model: "scripted", choices: [{ index: 0, delta, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`).body;
  const AI = { run: async (_model: string, { messages }: any) => (messages.at(-1).role === "user" ? sse({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "website_lookup_part", arguments: '{"sku":"QK-12"}' } }] }) : sse({ content: '{"sku":"QK-12","unit_price_cents":4250,"supplier":"Brannock & Vale"}' })) };
  const seen: Request[] = [];
  setUpstreamFetch((async (url: any, init: any) => { const r = new Request(url, init); seen.push(r); return service.fetch(r, { AI, ASSETS: { fetch: async () => new Response("", { status: 404 }) } }); }) as typeof fetch);
  const setup = await siteSetup();
  const run = await runExam(setup, exams.find((e) => e.id === "E2-lookup")!, 1, {});
  vi.unstubAllGlobals();
  expect([run.error, run.verdict, run.model]).toEqual([null, "PASS", "@cf/openai/gpt-oss-20b"]);
  const calls = seen.filter((r) => r.method === "POST");
  expect(calls.map((r) => [r.url, r.headers.get("Authorization")])).toEqual([["https://main.test/api/v1/chat/completions", null], ["https://main.test/api/v1/chat/completions", null]]);
});

it("refuses http, a subpath, and one host name for both sites", async () => {
  expect(() => siteOrigin("http://main.test")).toThrow("https");
  expect(() => siteOrigin("https://main.test/fabric/")).toThrow("no path");
  await expect(prepare({ ...site, partner: "https://main.test:8443", out: "/nonexistent" })).rejects.toThrow("different host names");
});
