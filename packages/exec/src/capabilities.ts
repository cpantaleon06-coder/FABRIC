// Capabilities as structured requirements, and the compatibility engine that compares what an
// agent network needs with what a runtime offers.

export type CapabilityId = "network.execute" | "site.actions" | "browser.execute" | "http.origin" | "mcp.tool" | "input.structured" | "output.structured" | "fs.local" | "state.persistent";
export const KNOWN_CAPABILITIES: CapabilityId[] = ["network.execute", "site.actions", "browser.execute", "http.origin", "mcp.tool", "input.structured", "output.structured", "fs.local", "state.persistent"];

// origins: for network.execute, the network's own origin; for http.origin and mcp.tool, the exact
// origins the network calls. reason: why it is needed.
export type Requirement = { capability: string; required: boolean; origins?: string[]; reason: string };
// restriction: a condition the runtime imposes (for example, consent before each origin).
export type Offer = { capability: CapabilityId; restriction?: string; origins?: "allowed_peers" | string[] };

export type Compatibility = "COMPATIBLE" | "COMPATIBLE_WITH_RESTRICTIONS" | "INCOMPATIBLE" | "UNKNOWN";
export type CompatibilityResult = {
  outcome: Compatibility;
  runtime: { id: string; version: string };
  required: Requirement[];
  available: Offer[];
  missing: { capability: string; reason: string }[];
  restricted: { capability: string; restriction: string }[];
  unknown: { capability: string; reason: string }[];
  security: string[];
  feasible: boolean;
  artifact_hash: string | null; // the inspection this result belongs to; a new hash invalidates it
};

const SECURITY: Partial<Record<CapabilityId, string>> = {
  "site.actions": "Site actions are the site's own code and run where the runtime runs.",
  "http.origin": "The network contacts other origins; each one sees what the network sends it.",
  "mcp.tool": "MCP tools run outside the page and may act on outside systems.",
  "fs.local": "Local file access can read private files.",
  "state.persistent": "Saved state can outlive the visit and must hold no secrets.",
};

// peers: the origins the artifact's own site allows (its origin and its allowed_peers), for an offer
// limited to "allowed_peers". Without them such an offer cannot be checked, so the outcome is UNKNOWN.
export function evaluateCompatibility(requirements: Requirement[] | null, runtime: { id: string; version: string; capabilities: Offer[] }, artifactHash: string | null = null, peers: string[] | null = null): CompatibilityResult {
  const r: CompatibilityResult = { outcome: "UNKNOWN", runtime: { id: runtime.id, version: runtime.version }, required: requirements ?? [], available: runtime.capabilities, missing: [], restricted: [], unknown: [], security: [], feasible: false, artifact_hash: artifactHash };
  if (!requirements) { r.unknown.push({ capability: "*", reason: "the artifact was not inspected, so its requirements are unknown" }); return r; }
  for (const req of requirements) {
    if (!KNOWN_CAPABILITIES.includes(req.capability as CapabilityId)) { r.unknown.push({ capability: req.capability, reason: "Fabric does not know this capability" }); continue; }
    const offer = runtime.capabilities.find((o) => o.capability === req.capability);
    if (!offer) { if (req.required) r.missing.push({ capability: req.capability, reason: req.reason }); continue; }
    if (offer.origins && req.origins?.length) {
      const allowed = offer.origins === "allowed_peers" ? peers : offer.origins;
      if (!allowed) { r.unknown.push({ capability: req.capability, reason: "the runtime allows only the site's peers, and they were not given" }); continue; }
      const outside = req.origins.filter((x) => !allowed.includes(x));
      const why = req.capability === "network.execute" ? `${outside.join(", ")} is another origin: this runtime runs only the networks of ${allowed.join(", ")}` : `${outside.join(", ")} not allowed by the runtime (${offer.origins === "allowed_peers" ? "not in the site's allowed_peers" : "not in its origins"})`;
      if (outside.length) { if (req.required) r.missing.push({ capability: req.capability, reason: why }); continue; }
    }
    const sec = SECURITY[req.capability as CapabilityId];
    if (sec && !r.security.includes(sec)) r.security.push(sec);
    if (offer.restriction) r.restricted.push({ capability: req.capability, restriction: offer.restriction });
  }
  r.outcome = r.missing.length ? "INCOMPATIBLE" : r.unknown.length ? "UNKNOWN" : r.restricted.length ? "COMPATIBLE_WITH_RESTRICTIONS" : "COMPATIBLE";
  r.feasible = r.outcome === "COMPATIBLE" || r.outcome === "COMPATIBLE_WITH_RESTRICTIONS";
  return r;
}

export function compatibilityReport(c: CompatibilityResult, network?: { name: string; version: string; hash: string }): string {
  const lines = [network ? `Network ${network.name}, version ${network.version}, hash ${network.hash}` : "Network: not inspected", `Runtime ${c.runtime.id} ${c.runtime.version}: ${c.outcome}`];
  lines.push(`Required: ${c.required.map((q) => q.capability + (q.origins?.length ? ` (${q.origins.join(", ")})` : "") + (q.required ? "" : " optional")).join("; ") || "none"}`);
  for (const m of c.missing) lines.push(`Missing: ${m.capability}: ${m.reason}`);
  for (const x of c.restricted) lines.push(`Restricted: ${x.capability}: ${x.restriction}`);
  for (const u of c.unknown) lines.push(`Unknown: ${u.capability}: ${u.reason}`);
  for (const s of c.security) lines.push(`Security: ${s}`);
  lines.push(c.feasible ? "Execution is feasible." : "Execution is not feasible as declared.");
  return lines.join("\n");
}
