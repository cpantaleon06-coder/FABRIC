// Inspect a published agent artifact: fetch its manifest and network definitions, validate them,
// hash them and derive what they need from a runtime. Nothing fetched here is executed: the
// actions module is hashed so a later run can detect a change, and the official runtime loads it.
import Ajv from "ajv";
import { canonicalJson, sha256 } from "@fabric/core";
import type { Requirement } from "./capabilities.ts";
import { LIMITS, readText, withDeadline } from "./limits.ts";
// The official runtime's own parser and validator, unchanged: a network is judged by the rules
// that will run it. The runtime ships plain JavaScript without type declarations.
// @ts-ignore
import { parseHocon } from "../../../vendor/agentic-web/runtime/hocon.js";
// @ts-ignore
import { AgentNetwork, validateNetwork } from "../../../vendor/agentic-web/runtime/kernel.js";
// @ts-ignore
import { resolveUrl } from "../../../vendor/agentic-web/runtime/remote.js";

const ajv = new Ajv({ allErrors: true, strict: false });
const validateManifest = ajv.compile({
  type: "object",
  required: ["networks"],
  properties: {
    networks: { type: "array", minItems: 1, items: { type: "object", required: ["name", "hocon", "front_man"], properties: { name: { type: "string", minLength: 1 }, hocon: { type: "string", minLength: 1 }, front_man: { type: "string", minLength: 1 } } } },
    allowed_peers: { type: "array", items: { type: "string" } },
    actions: { type: "object", properties: { module: { type: "string" } } },
  },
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
  actions: { module_url: string | null; module_hash: string | null; module_error: string | null; tools: string[] };
  networks: InspectedNetwork[];
  artifact_hash: string; // over the manifest, every network, the actions module and links.json
  documents: Record<string, unknown>; // the parsed manifest and networks, as fetched
};

const isLoopback = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) || u.hostname.endsWith(".localhost") || u.hostname.endsWith(".test");
// Production endpoints must use HTTPS; loopback and .test hosts are development.
export const secureOrigin = (url: string) => { const u = new URL(url); return u.protocol === "https:" || isLoopback(u); };

// A public file as it is now. "no-cache" makes the browser ask the site about its stored copy with a
// conditional request (a 304 sends no body), so a file with a long max-age cannot hide a change.
export const getText = (url: string, f: typeof fetch, signal?: AbortSignal): Promise<string> =>
  withDeadline(async (s) => {
    const res = await f(url, { cache: "no-cache", signal: s });
    if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
    return readText(res);
  }, LIMITS.wait_ms, signal);

// What was worked out from each artifact's exact bytes. An entry never replaces a read: every file is
// fetched each time, and the entry is used only when all of them are byte for byte the same.
type Seen = { urls: string[]; texts: (string | null)[]; inspection: Inspection };
const seen = new Map<string, Seen>();
const SEEN_MAX = 16; // artifacts
const SEEN_CHARS = 2 ** 20; // larger ones are worked out again

export async function inspectArtifact(manifestUrl: string, f: typeof fetch = fetch): Promise<Inspection> {
  const before = seen.get(manifestUrl);
  // The files this artifact had last time are read together with its manifest, which saves a round trip.
  // Only from the manifest's own origin: another one is contacted only if today's manifest names it.
  const early = new Map<string, Promise<string>>();
  for (const u of before?.urls ?? []) if (new URL(u).origin === new URL(manifestUrl).origin) { const p = getText(u, f); p.catch(() => {}); early.set(u, p); }
  const read = (u: string) => early.get(u) ?? getText(u, f);
  const manifestText = await getText(manifestUrl, f);
  let parsed: unknown;
  try { parsed = JSON.parse(manifestText); } catch (err: any) { throw new Error(`${manifestUrl} is not JSON: ${err.message}`); }
  const mv = validateManifest(parsed);
  // Fields are read from an object even when the document is not one; validation already reports that.
  const manifest: any = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  const manifest_validation = { ok: !!mv, errors: (validateManifest.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) };
  // A peer that is not a URL is reported, not fatal: one bad entry must not hide the rest.
  const urlOrNull = (u: unknown, rel?: string) => { try { return new URL(String(u), rel); } catch { return null; } };
  const peers = Array.isArray(manifest.allowed_peers) ? manifest.allowed_peers : [];
  const allowed: string[] = peers.map((p: unknown) => urlOrNull(p, manifestUrl)?.origin).filter((o: string | undefined): o is string => !!o && o !== "null");
  for (const p of peers) if (!urlOrNull(p, manifestUrl)) manifest_validation.errors.push(`allowed_peers: ${String(p)} is not a URL`);
  manifest_validation.ok = manifest_validation.errors.length === 0;
  const networks: InspectedNetwork[] = [];
  const documents: Record<string, unknown> = { [manifestUrl]: parsed };
  const entries: any[] = mv ? manifest.networks : [];
  const base = new URL("./", manifestUrl).href;
  const moduleUrl = manifest.actions?.module ? new URL(manifest.actions.module, manifestUrl).href : null;
  // Fetched together; the results are read in manifest order, so the hashes do not depend on timing.
  // Another site's actions module is usually not readable from this origin (the spec keeps it on its
  // owner's normal browser policy): record that, rather than fail the whole inspection.
  let moduleError: string | null = null;
  const linksUrl = resolveUrl(base, "/links.json");
  const [moduleText, linksText, ...texts] = await Promise.all([
    moduleUrl ? read(moduleUrl).catch((err: Error) => ((moduleError = err.message), null)) : null,
    // As the runtime does: a missing or unreadable links.json means no published links.
    read(linksUrl).catch(() => null),
    ...entries.map((e) => read(resolveUrl(base, e.hocon)).then((t) => ({ t }), (err: Error) => ({ err }))),
  ]);
  const got = [manifestText, moduleText, linksText, ...texts.map((x) => (x as { t?: string }).t ?? null)];
  const whole = !moduleError && texts.every((x) => "t" in (x as object));
  if (whole && before?.texts.length === got.length && before.texts.every((t, i) => t === got[i])) return { ...structuredClone(before.inspection), retrieved_at: new Date().toISOString() };
  let linksDoc: any = null;
  try { linksDoc = linksText && JSON.parse(linksText); } catch { /* unreadable: no published links */ }
  if (linksDoc) documents[linksUrl] = linksDoc;
  for (const [i, entry] of entries.entries()) {
    const url = resolveUrl(base, entry.hocon);
    const errors: string[] = [];
    const warnings: string[] = [];
    let net: any = null;
    try {
      const file = texts[i] as { t?: string; err?: Error };
      if (file.err) throw file.err;
      net = parseHocon(file.t!);
    } catch (err: any) {
      errors.push(`cannot read the definition: ${err.message}`);
    }
    let remote: string[] = [];
    let mcp: string[] = [];
    if (net) {
      // Mirrors the engine's compile step: published links are merged before validation. The runtime's
      // validator throws on some malformed documents; that is this network's error, not the inspection's.
      try {
        const config = { ...net, links: { ...(net.links ?? {}), ...(linksDoc?.networks?.[entry.name] ?? {}) } };
        const v = validateNetwork(new AgentNetwork(config, entry.name));
        errors.push(...v.errors);
        warnings.push(...v.warnings);
        remote = [...new Set<string>(v.externals.map((r: string) => (r.startsWith("/") ? resolveUrl(base, r) : r)))];
        mcp = [...new Set<string>(v.mcps)];
      } catch (err: any) {
        errors.push(`the official runtime cannot read this network: ${err.message}`);
      }
      if (!(Array.isArray(net.tools) ? net.tools : []).some((t: any) => t?.name === entry.front_man)) errors.push(`front agent ${entry.front_man} is not in the network`);
    }
    for (const r of [...remote, ...mcp]) {
      const u = urlOrNull(r);
      if (!u) { errors.push(`${r} is not a URL`); continue; }
      if (!secureOrigin(u.href)) errors.push(`${u.href} is not HTTPS`);
      if (remote.includes(r) && u.origin !== new URL(base).origin && !allowed.includes(u.origin)) warnings.push(`${u.origin} is not in allowed_peers, so the runtime will refuse it`);
    }
    const tools: any[] = Array.isArray(net?.tools) ? net.tools.filter((t: any) => t && typeof t === "object") : [];
    const hash = await sha256(canonicalJson(net));
    documents[url] = net;
    networks.push({
      name: entry.name, url, version: hash.slice(0, 19), hash, front_man: entry.front_man, agents: tools.filter((t) => t.instructions && !t.toolbox).map((t) => t.name),
      dependencies: { site_tools: tools.filter((t) => t.toolbox).map((t) => t.name), remote, mcp },
      limits: { max_steps: net?.max_steps ?? null }, model: net?.llm_config?.model_name ?? null, validation: { ok: errors.length === 0, errors, warnings },
    });
  }
  const moduleHash = moduleText == null ? null : await sha256(moduleText);
  const manifestHash = await sha256(canonicalJson(parsed));
  const router = manifest.llm_router?.byok_router ?? manifest.llm_router?.base_url;
  const inspection: Inspection = {
    schema: "fabric.inspection/1", manifest_url: manifestUrl, origin: new URL(manifestUrl).origin, retrieved_at: new Date().toISOString(),
    protocol: "open-agentic-web/agent-manifest", manifest_hash: manifestHash, manifest_validation, allowed_peers: allowed, provider_origin: urlOrNull(router)?.protocol.startsWith("http") ? urlOrNull(router)!.origin : null,
    actions: { module_url: moduleUrl, module_hash: moduleHash, module_error: moduleError, tools: Array.isArray(manifest.actions?.agentTools) ? manifest.actions.agentTools.map((t: any) => (typeof t === "string" ? t : String(t?.name ?? ""))) : [] }, networks,
    artifact_hash: await sha256(canonicalJson({ manifest: manifestHash, networks: networks.map((n) => [n.name, n.hash]), module: moduleHash, links: linksDoc ? await sha256(canonicalJson(linksDoc)) : null })),
    documents,
  };
  seen.delete(manifestUrl);
  if (whole && got.reduce((n, t) => n + (t?.length ?? 0), 0) <= SEEN_CHARS) {
    // A copy, so nothing a caller does to its inspection can reach the next one.
    seen.set(manifestUrl, { urls: [...(moduleUrl ? [moduleUrl] : []), linksUrl, ...entries.map((e) => resolveUrl(base, e.hocon))], texts: got, inspection: structuredClone(inspection) });
    if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value!);
  }
  return inspection;
}

// The model router the site pays for, which takes no key (spec section 4), or null.
export function sitePaidRouter(inspection: Inspection): string | null {
  const r = (inspection.documents[inspection.manifest_url] as any)?.llm_router;
  return r?.publisher_funded === true && r.mock !== true && typeof r.base_url === "string" ? r.base_url.replace(/\/+$/, "") : null;
}

// What a network needs from a runtime, as structured requirements.
export function requirementsOf(inspection: Inspection, network: string): Requirement[] | null {
  const n = inspection.networks.find((x) => x.name === network);
  if (!n || !n.validation.ok) return null;
  // origins: a runtime runs only its own site's networks, so the network's origin is part of the requirement.
  const req: Requirement[] = [{ capability: "network.execute", required: true, origins: [inspection.origin], reason: "an Open Agentic Web network definition must be run by an engine that knows the format" }];
  if (n.dependencies.site_tools.length) req.push({ capability: "site.actions", required: true, reason: `the network calls the site's own actions (${n.dependencies.site_tools.join(", ")})` });
  const remote = [...new Set(n.dependencies.remote.map((u) => new URL(u).origin))];
  if (remote.length) req.push({ capability: "http.origin", required: true, origins: remote, reason: "the network calls agents on other origins" });
  if (n.dependencies.mcp.length) req.push({ capability: "mcp.tool", required: true, origins: n.dependencies.mcp, reason: "the network calls MCP servers" });
  return req;
}

// The origins a site lets its networks call: its own and its allowed_peers.
export const peersOf = (i: Inspection) => [i.origin, ...i.allowed_peers];

// Fetch the artifact again: a different artifact_hash means the earlier inspection, and any
// compatibility result built on it, no longer holds.
export async function recheckArtifact(previous: Inspection, f: typeof fetch = fetch): Promise<{ changed: boolean; changes: string[]; current: Inspection }> {
  const current = await inspectArtifact(previous.manifest_url, f);
  const changes: string[] = [];
  if (current.manifest_hash !== previous.manifest_hash) changes.push("manifest");
  if (current.actions.module_hash !== previous.actions.module_hash) changes.push("actions module");
  if (current.actions.module_error) changes.push(`actions module unreadable (${current.actions.module_error})`);
  for (const n of current.networks) if (previous.networks.find((p) => p.name === n.name)?.hash !== n.hash) changes.push(`network ${n.name}`);
  const changed = current.artifact_hash !== previous.artifact_hash || !!current.actions.module_error;
  if (changed && !changes.length) changes.push("links.json");
  return { changed, changes, current };
}

// The inspection without the fetched documents, for reports and hashing.
export const canonicalInspection = (i: Inspection) => canonicalJson({ ...i, documents: undefined, retrieved_at: undefined });
