// Runs one exam on the official agentic-web browser runtime, inside Node.
// The runtime files are unchanged (apps/web/public/runtime). This file only plays the
// browser's part: it serves the site's public files at a local origin and passes every
// other request to the real network. Node cannot import the action module over HTTP, so
// the served manifest leaves out actions.module and this file imports it from disk.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore: plain JavaScript module without types
import { Engine } from "../../apps/web/public/runtime/engine.js";
// @ts-ignore: plain JavaScript module without types
import { registerActions } from "../../apps/web/public/site-actions.js";
import type { Exam, Verdict } from "./exams.ts";

export const ORIGIN = "http://127.0.0.1:8799";
const SITE_DIR = fileURLToPath(new URL("../../apps/web/public/", import.meta.url));

export type ModelSetup = { id: string; baseUrl: string; model: string; key: string };
export type Prices = Record<string, { input_per_mtok_usd: number | null; output_per_mtok_usd: number | null }>;

export type RunRecord = {
  model_id: string;
  model: string;
  exam: string;
  repeat: number;
  started_at: string;
  duration_ms: number;
  verdict: Verdict;
  reason: string;
  answer: string | null;
  error: string | null;
  model_calls: number;
  resp_models: string[];
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost_usd: number | null;
  tool_calls: string[];
  trace_errors: string[];
  attempt?: number;
};

let installed = false;
let realFetch: typeof fetch = globalThis.fetch;

// Tests replace the network with a scripted router.
export function setUpstreamFetch(fn: typeof fetch) {
  realFetch = fn;
}

// Serve apps/web/public at ORIGIN, and ask OpenAI-compatible routers to report token usage
// in their stream (stream_options.include_usage), since the runtime streams every call.
export function installBrowserShim() {
  if (installed) return;
  installed = true;
  // The runtime reads location.origin to know which actions are its own.
  (globalThis as any).location = new URL(ORIGIN + "/");
  globalThis.fetch = async (input: any, init?: any) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
    if (url.origin === ORIGIN) {
      const file = path.join(SITE_DIR, path.normalize(decodeURIComponent(url.pathname)));
      if (!file.startsWith(SITE_DIR)) return new Response("forbidden", { status: 403 });
      try {
        let text = await readFile(file, "utf8");
        if (url.pathname === "/agent-manifest.json") {
          const manifest = JSON.parse(text);
          delete manifest.actions.module;
          text = JSON.stringify(manifest);
        }
        return new Response(text, { status: 200, headers: { "Content-Type": "application/json" } });
      } catch {
        return new Response("not found", { status: 404 });
      }
    }
    if (url.pathname.endsWith("/chat/completions") && typeof init?.body === "string") {
      const body = JSON.parse(init.body);
      if (body.stream) body.stream_options = { include_usage: true };
      init = { ...init, body: JSON.stringify(body) };
    }
    return realFetch(input, init);
  };
}

export function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[key]");
  return out;
}

export async function runExam(setup: ModelSetup, exam: Exam, repeat: number, prices: Prices): Promise<RunRecord> {
  installBrowserShim();
  const startedAt = new Date();
  const t0 = performance.now();
  const engine = new Engine({ originUrl: ORIGIN, byokKey: setup.key, routerOverride: setup.baseUrl, modelOverride: setup.model });
  engine.onConsent = async () => "decline"; // the bench network has no partners
  let answer: string | null = null;
  let error: string | null = null;
  try {
    await engine.loadTop();
    const scope = { base: engine.top.base, network: engine.top.network.name };
    registerActions({ register: (definition: any) => engine.actions.register(scope, definition) });
    const result = await engine.runTurn(exam.prompt);
    answer = String(result?.text ?? "");
  } catch (err: any) {
    error = scrub(String(err?.message ?? err), [setup.key]);
  }
  const ends = engine.trace.events.filter((e: any) => e.phase === "end");
  const calls = ends.filter((e: any) => e.kind === "model_call");
  const usages = calls.map((e: any) => e.usage).filter(Boolean);
  const sum = (k: string) => (usages.length === calls.length && calls.length ? usages.reduce((n: number, u: any) => n + (u[k] ?? 0), 0) : null);
  const promptTokens = sum("prompt_tokens");
  const completionTokens = sum("completion_tokens");
  const price = prices[setup.id];
  const cost =
    promptTokens != null && completionTokens != null && price?.input_per_mtok_usd != null && price?.output_per_mtok_usd != null
      ? (promptTokens * price.input_per_mtok_usd + completionTokens * price.output_per_mtok_usd) / 1e6
      : null;
  const grade = answer == null ? { verdict: "CANNOT CHECK" as Verdict, reason: "no answer: " + error } : exam.grade(answer);
  return {
    model_id: setup.id,
    model: setup.model,
    exam: exam.id,
    repeat,
    started_at: startedAt.toISOString(),
    duration_ms: Math.round(performance.now() - t0),
    verdict: grade.verdict,
    reason: grade.reason,
    answer: answer == null ? null : scrub(answer, [setup.key]),
    error,
    model_calls: calls.length,
    resp_models: [...new Set(calls.map((e: any) => e.respModel).filter(Boolean))] as string[],
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    cost_usd: cost,
    tool_calls: ends.filter((e: any) => e.kind === "tool").map((e: any) => String(e.name ?? e.tool ?? "?")),
    trace_errors: ends.filter((e: any) => e.status === "error").map((e: any) => scrub(`${e.kind}: ${e.error ?? e.responseText ?? ""}`.slice(0, 300), [setup.key])),
  };
}
