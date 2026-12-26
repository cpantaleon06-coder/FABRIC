// Inspect a published agent artifact: fetch its manifest and network definitions, validate them,
// hash them and derive what they need from a runtime. Nothing fetched here is executed: the
// actions module is hashed so a later run can detect a change, and the official runtime loads it.
import Ajv from "ajv";
import { canonicalJson, sha256 } from "@fabric/core";
import type { Requirement } from "./capabilities.ts";

const ajv = new Ajv({ allErrors: true, strict: false });
const validateManifest = ajv.compile({
  type: "object",
  required: ["networks"],
  properties: {
    networks: { type: "array", minItems: 1, items: { type: "object", required: ["name", "hocon", "front_man"], properties: { name: { type: "string", minLength: 1 }, hocon: { type: "string", minLength: 1 }, front_man: { type: "string", minLength: 1 } } } },
    allowed_peers: { type: "array", items: { type: "string" } },
    actions: { type: "object", properties: { module: { type: "string" }, agentTools: { type: "array", items: { type: "string" } } } },
  },
});
const validateNetwork = ajv.compile({
  type: "object",
  required: ["tools"],
  properties: { tools: { type: "array", minItems: 1, items: { type: "object", required: ["name"], properties: { name: { type: "string", minLength: 1 }, tools: { type: "array", items: { type: "string" } } } } } },
});

export type InspectedNetwork = {
  name: string;
  url: string;
  version: string; // "sha256:" + 12 hex of the definition: a URL is not a version
  hash: string;
  front_man: string;
  agents: string[];
  dependencies: { site_tools: string[]; remote: string[]; mcp: string[] };
  limits: { max_steps: number | null };
  model: string | null;
  validation: { ok: boolean; errors: string[]; warnings: string[] };
};

export type Inspection = {
  schema: "fabric.inspection/1";
  manifest_url: string;
  origin: string;
  retrieved_at: string;
  protocol: string;
  manifest_hash: string;
  manifest_validation: { ok: boolean; errors: string[] };
  allowed_peers: string[];
  provider_origin: string | null;
  actions: { module_url: string | null; module_hash: string | null; tools: string[] };
  networks: InspectedNetwork[];
  artifact_hash: string; // over the manifest, every network and the actions module
  documents: Record<string, unknown>; // the parsed manifest and networks, as fetched
};

const isLoopback = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) || u.hostname.endsWith(".localhost") || u.hostname.endsWith(".test");
// Production endpoints must use HTTPS; loopback and .test hosts are development.
export const secureOrigin = (url: string) => { const u = new URL(url); return u.protocol === "https:" || isLoopback(u); };
// The runtime's own rule (kernel.js): an external tool URL whose host or path names "mcp" is an MCP server.
const isMcp = (u: URL) => u.hostname.split(".").includes("mcp") || u.pathname.split("/").includes("mcp");

async function getText(url: string, f: typeof fetch): Promise<string> {
  const res = await f(url);
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
  return res.text();
}

export async function inspectArtifact(manifestUrl: string, f: typeof fetch = fetch): Promise<Inspection> {
  const manifestText = await getText(manifestUrl, f);
  const manifest = JSON.parse(manifestText);
  const mv = validateManifest(manifest);
  const manifest_validation = { ok: !!mv, errors: (validateManifest.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) };
  const allowed = (manifest.allowed_peers ?? []).map((p: string) => new URL(p).origin);
  const networks: InspectedNetwork[] = [];
  const documents: Record<string, unknown> = { [manifestUrl]: manifest };
  const entries: any[] = mv ? manifest.networks : [];
  const moduleUrl = manifest.actions?.module ? new URL(manifest.actions.module, manifestUrl).href : null;
  // Fetched together; the results are read in manifest order, so the hashes do not depend on timing.
  const [moduleText, ...texts] = await Promise.all([
    moduleUrl ? getText(moduleUrl, f) : null,
    ...entries.map((e) => getText(new URL(e.hocon, manifestUrl).href, f).then((t) => ({ t }), (err: Error) => ({ err }))),
  ]);
  for (const [i, entry] of entries.entries()) {
    const url = new URL(entry.hocon, manifestUrl).href;
    const errors: string[] = [];
    const warnings: string[] = [];
    let net: any = null;
    try {
      const got = texts[i] as { t?: string; err?: Error };
      if (got.err) throw got.err;
      net = JSON.parse(got.t!);
    } catch (err: any) {
      errors.push(`cannot read the definition as JSON: ${err.message}`); // shortcut: HOCON definitions are not parsed here; the runtime's parser would be the one to reuse.
    }
    if (net && !validateNetwork(net)) errors.push(...(validateNetwork.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`));
    const tools: any[] = net?.tools ?? [];
    const names = tools.map((t) => t.name);
    if (net && !names.includes(entry.front_man)) errors.push(`front agent ${entry.front_man} is not in the network`);
    const refs = [...new Set(tools.flatMap((t) => (Array.isArray(t.tools) ? t.tools : [])))] as string[];
    const external = refs.filter((r) => /^https?:\/\//.test(r)).map((r) => new URL(r));
    for (const r of refs) if (!/^https?:\/\//.test(r) && !names.includes(r)) errors.push(`tool ${r} is not defined`);
    for (const u of external) {
      if (!secureOrigin(u.href)) errors.push(`${u.href} is not HTTPS`);
      if (!allowed.includes(u.origin)) warnings.push(`${u.origin} is not in allowed_peers, so the runtime will refuse it`);
    }
    const hash = await sha256(canonicalJson(net));
    documents[url] = net;
    networks.push({
      name: entry.name, url, version: hash.slice(0, 19), hash, front_man: entry.front_man, agents: tools.filter((t) => t.instructions && !t.toolbox).map((t) => t.name),
      dependencies: { site_tools: tools.filter((t) => t.toolbox).map((t) => t.name), remote: external.filter((u) => !isMcp(u)).map((u) => u.href), mcp: external.filter(isMcp).map((u) => u.href) },
      limits: { max_steps: net?.max_steps ?? null }, model: net?.llm_config?.model_name ?? null, validation: { ok: errors.length === 0, errors, warnings },
    });
  }
  const moduleHash = moduleText == null ? null : await sha256(moduleText);
  const manifestHash = await sha256(canonicalJson(manifest));
  const router = manifest.llm_router?.byok_router ?? manifest.llm_router?.base_url;
  return {
    schema: "fabric.inspection/1", manifest_url: manifestUrl, origin: new URL(manifestUrl).origin, retrieved_at: new Date().toISOString(),
    protocol: "open-agentic-web/agent-manifest", manifest_hash: manifestHash, manifest_validation, allowed_peers: allowed, provider_origin: router ? new URL(router).origin : null,
    actions: { module_url: moduleUrl, module_hash: moduleHash, tools: manifest.actions?.agentTools ?? [] }, networks,
    artifact_hash: await sha256(canonicalJson({ manifest: manifestHash, networks: networks.map((n) => [n.name, n.hash]), module: moduleHash })),
    documents,
  };
}

// What a network needs from a runtime, as structured requirements.
export function requirementsOf(inspection: Inspection, network: string): Requirement[] | null {
  const n = inspection.networks.find((x) => x.name === network);
  if (!n || !n.validation.ok) return null;
  const req: Requirement[] = [{ capability: "browser.execute", required: true, reason: "an Open Agentic Web network runs in the official browser runtime" }];
  const remote = [...new Set(n.dependencies.remote.map((u) => new URL(u).origin))];
  if (remote.length) req.push({ capability: "http.origin", required: true, origins: remote, reason: "the network calls agents on other origins" });
  if (n.dependencies.mcp.length) req.push({ capability: "mcp.tool", required: true, origins: n.dependencies.mcp, reason: "the network calls MCP servers" });
  return req;
}

// Fetch the artifact again: a different artifact_hash means the earlier inspection, and any
// compatibility result built on it, no longer holds.
export async function recheckArtifact(previous: Inspection, f: typeof fetch = fetch): Promise<{ changed: boolean; changes: string[]; current: Inspection }> {
  const current = await inspectArtifact(previous.manifest_url, f);
  const changes: string[] = [];
  if (current.manifest_hash !== previous.manifest_hash) changes.push("manifest");
  if (current.actions.module_hash !== previous.actions.module_hash) changes.push("actions module");
  for (const n of current.networks) if (previous.networks.find((p) => p.name === n.name)?.hash !== n.hash) changes.push(`network ${n.name}`);
  return { changed: current.artifact_hash !== previous.artifact_hash, changes, current };
}

// The inspection without the fetched documents, for reports and hashing.
export const canonicalInspection = (i: Inspection) => canonicalJson({ ...i, documents: undefined, retrieved_at: undefined });
