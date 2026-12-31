// Runs one exam on the official agentic-web browser runtime, inside Node.
// The runtime files are unchanged (vendor/agentic-web/runtime). This file only plays the
// browser's part: it serves the site's public files at a local origin and passes every
// other request to the real network. Node cannot import the action module over HTTP, so
// the served manifest leaves out actions.module and this file imports it from disk.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore: plain JavaScript module without types
import { Engine } from "../../../vendor/agentic-web/runtime/engine.js";
// @ts-ignore: plain JavaScript module without types
import { registerActions } from "../../../apps/web/public/site-actions.js";
import { capsuleFromExamRun, runExamOnEngine, scrub, type Capsule, type Exam, type ExamRun, type PinnedNetwork } from "@fabric/core";
export { scrub };

export const ORIGIN = "http://127.0.0.1:8799";
// FABRIC_SITE_DIR: the prepared folder of a hosted site (scripts/site/host-sites.mjs), whose network names the real partner.
const SITE_DIR = process.env.FABRIC_SITE_DIR ? path.resolve(process.env.FABRIC_SITE_DIR) + path.sep : fileURLToPath(new URL("../../../apps/web/public/", import.meta.url));

export type ModelSetup = { id: string; baseUrl: string; model: string; key: string };
export type Prices = Record<string, { input_per_mtok_usd: number | null; output_per_mtok_usd: number | null }>;

export type RunRecord = ExamRun & { model_id: string; model: string; repeat: number; cost_usd: number | null; attempt?: number };

const ENV_FILE = new URL("../../../.env", import.meta.url);
function repoEnv() {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  return process.env;
}

// "provider" or "provider:model", with the provider's key, URL and default model from .env.
export function modelSetup(spec: string, env: NodeJS.ProcessEnv = repoEnv()): ModelSetup {
  const [provider, modelOverride] = spec.split(/:(.*)/s);
  const P = provider.toUpperCase();
  const setup = { id: spec, key: env[`${P}_API_KEY`] ?? "", baseUrl: (env[`${P}_BASE_URL`] ?? "").replace(/\/$/, ""), model: modelOverride || env[`${P}_MODEL`] || "" };
  if (!setup.key || !setup.baseUrl || !setup.model) throw new Error(`Set ${P}_API_KEY, ${P}_BASE_URL and a model in .env`);
  return setup;
}

// The model a hosted site pays for, as its published files name it: no key, no override.
export async function siteSetup(): Promise<ModelSetup> {
  const read = async (f: string) => JSON.parse(await readFile(path.join(SITE_DIR, f), "utf8"));
  const { llm_router, networks } = await read("agent-manifest.json");
  if (llm_router.publisher_funded !== true) throw new Error("This site does not pay for a model: set FABRIC_SITE_DIR to a folder prepared by scripts/site/host-sites.mjs");
  return { id: "site", key: "", baseUrl: llm_router.base_url, model: (await read(networks[0].hocon)).llm_config.model_name };
}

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

export async function runExam(setup: ModelSetup, exam: Exam, repeat: number, prices: Prices, pinned?: PinnedNetwork): Promise<RunRecord> {
  installBrowserShim();
  // Without a key the runtime takes the router and model from the site's own files.
  const engine = new Engine({ originUrl: ORIGIN, ...(setup.key ? { byokKey: setup.key, routerOverride: setup.baseUrl, modelOverride: setup.model } : {}) });
  const run = await runExamOnEngine(engine, exam, {
    pinned,
    secrets: [setup.key],
    register: (e) => registerActions({ register: (definition: any) => e.actions.register({ base: e.top.base, network: e.top.network.name }, definition) }),
  });
  const price = prices[setup.id];
  const cost =
    run.prompt_tokens != null && run.completion_tokens != null && price?.input_per_mtok_usd != null && price?.output_per_mtok_usd != null
      ? (run.prompt_tokens * price.input_per_mtok_usd + run.completion_tokens * price.output_per_mtok_usd) / 1e6
      : null;
  return { model_id: setup.id, model: setup.model, repeat, cost_usd: cost, ...run };
}

// The capsule a run leaves, so anyone can import it and re-run its check on their own model.
// FABRIC_SITE_URL is where the site is published (default: its local address).
// over.network: the network that actually ran, when it is not the published one (a child team).
export async function capsuleForRun(rec: RunRecord, exam: Exam, setup: ModelSetup, over: { network?: unknown; claim?: string } = {}): Promise<Capsule> {
  const manifest = JSON.parse(await readFile(path.join(SITE_DIR, "agent-manifest.json"), "utf8"));
  const net = manifest.networks[0];
  const network = over.network ?? JSON.parse(await readFile(path.join(SITE_DIR, net.hocon), "utf8"));
  const site = (process.env.FABRIC_SITE_URL ?? "http://127.0.0.1:4173/").replace(/\/?$/, "/");
  return capsuleFromExamRun(exam, rec, {
    network,
    networkUrl: site + net.name,
    model: setup.model,
    provider: new URL(setup.baseUrl).host,
    author: { agent: "fabric-bench" },
    costUsd: rec.cost_usd,
    claim: over.claim,
  });
}
