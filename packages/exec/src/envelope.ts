// The portable execution envelope: what is needed to identify, authorize, run and verify one
// execution, and nothing else. It never holds keys, passwords, history or model reasoning.
import type { Requirement } from "./capabilities.ts";
import type { Inspection } from "./inspect.ts";

export type Envelope = {
  schema: "fabric.envelope/1";
  execution_id: string;
  network: { manifest_url: string; name: string; url: string };
  network_version: string;
  network_hash: string;
  artifact_hash: string;
  runtime: { id: string; version: string };
  capabilities: Requirement[];
  input_schema: string;
  output_schema: string;
  constraints: { max_steps: number | null; allowed_origins: string[]; consent_required_for: string[] };
  timeout_ms: number;
  limits: { max_model_calls: number | null };
  policies: string[];
  initiating_origin: string;
  created_at: string;
  expires_at: string;
};

export const DEFAULT_POLICIES = ["consent-before-each-origin", "no-credential-forwarding", "sensitive-fields-withheld", "no-chat-history-to-partners"];

export function createEnvelope(o: {
  inspection: Inspection; network: string; runtime: { id: string; version: string }; capabilities: Requirement[];
  initiating_origin: string; input_schema?: string; output_schema?: string; timeout_ms?: number; ttl_ms?: number; max_model_calls?: number | null; id?: string;
}): Envelope {
  const n = o.inspection.networks.find((x) => x.name === o.network);
  if (!n) throw new Error(`the artifact has no network ${o.network}`);
  const now = Date.now();
  const remote = [...new Set([...n.dependencies.remote, ...n.dependencies.mcp].map((u) => new URL(u).origin))];
  return {
    schema: "fabric.envelope/1", execution_id: o.id ?? crypto.randomUUID(),
    network: { manifest_url: o.inspection.manifest_url, name: n.name, url: n.url }, network_version: n.version, network_hash: n.hash, artifact_hash: o.inspection.artifact_hash,
    runtime: o.runtime, capabilities: o.capabilities, input_schema: o.input_schema ?? "fabric:text", output_schema: o.output_schema ?? "fabric:text",
    constraints: { max_steps: n.limits.max_steps, allowed_origins: remote.filter((x) => o.inspection.allowed_peers.includes(x)), consent_required_for: remote },
    timeout_ms: o.timeout_ms ?? 120000, limits: { max_model_calls: o.max_model_calls ?? null }, policies: DEFAULT_POLICIES, initiating_origin: o.initiating_origin,
    created_at: new Date(now).toISOString(), expires_at: new Date(now + (o.ttl_ms ?? 15 * 60000)).toISOString(),
  };
}

const FORBIDDEN_KEY = /(^|_)(key|api_?key|password|secret|token|authorization|cookie|credential|history|messages|reasoning)s?$/i;

// Check an envelope from anywhere: required fields, expiry, and no field that could hold a secret
// or private context. secrets: known values (such as the visitor's key) that must not appear.
export function validateEnvelope(e: any, o: { secrets?: string[]; now?: number } = {}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  for (const k of ["execution_id", "network", "network_hash", "artifact_hash", "runtime", "initiating_origin", "created_at", "expires_at"]) if (e?.[k] == null) errors.push(`missing ${k}`);
  if (e?.schema !== "fabric.envelope/1") errors.push("unknown envelope schema");
  if (e?.expires_at && Date.parse(e.expires_at) <= (o.now ?? Date.now())) errors.push("expired");
  const walk = (v: any, path: string) => {
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (FORBIDDEN_KEY.test(k)) errors.push(`${path}/${k} may hold a secret or private context`); walk(x, `${path}/${k}`); }
  };
  walk(e, "");
  const text = JSON.stringify(e ?? {});
  for (const s of o.secrets ?? []) if (s && text.includes(s)) errors.push("a known secret appears in the envelope");
  return { ok: errors.length === 0, errors };
}
