// Fabric core: the work capsule format and the agent fingerprint. Runs in the browser and in Node.
import Ajv from "ajv";
import schema from "./capsule.schema.json" with { type: "json" };

export type Verdict = "PASS" | "FAIL" | "CANNOT CHECK";

export type Capsule = {
  capsule_version: 1;
  id: string;
  created_at: string;
  author?: { name?: string; agent?: string };
  claim: string;
  output: { text?: string; files?: { path: string; sha256: string }[] };
  evidence: { kind: "log" | "url" | "file" | "quote"; ref: string; sha256?: string }[];
  check: { kind: "exam"; exam_id: string; network_url: string } | { kind: "command"; command: string; expect_exit_code?: number };
  setup: {
    model: string;
    provider?: string;
    tools: string[];
    limits: { max_steps?: number; max_tokens?: number; timeout_ms?: number };
    agent_fingerprint: string;
  };
  cost: { usd: number | null; prompt_tokens?: number | null; completion_tokens?: number | null };
  result: { verdict: Verdict; reason: string };
};

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const ajv = new Ajv({ allErrors: true, formats: { "date-time": (s: string) => DATE_TIME.test(s) && !Number.isNaN(Date.parse(s)) } });
const validate = ajv.compile(schema);

// An imported capsule is untrusted input: check it against the schema before using any field.
export function validateCapsule(data: unknown): { ok: true; capsule: Capsule } | { ok: false; errors: string[] } {
  if (validate(data)) return { ok: true, capsule: data as Capsule };
  return { ok: false, errors: (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) };
}

// JSON with sorted object keys, so equal setups hash the same whatever their key order.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// The agent fingerprint: a hash of what decides how the agent behaves. Tool order does not matter.
export async function agentFingerprint(setup: {
  network: unknown;
  model: string;
  tools: string[];
  limits: Capsule["setup"]["limits"];
}): Promise<string> {
  const text = canonicalJson({ ...setup, tools: [...setup.tools].sort() });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return "sha256:" + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
