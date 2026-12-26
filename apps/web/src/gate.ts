// The page's one consent gate: every file Fabric reads from another origin (discovery, inspection)
// is fetched through it, after the visitor allows that origin. The runtime keeps its own consent
// card for partner agents.
import { OriginGate } from "@fabric/exec";

export const gate = new OriginGate(
  (origin) => window.confirm(`Read public files from ${origin}? Fabric sends a plain request for its published files, with no key, no chat and no cookies.`),
  (...a) => fetch(...a),
  location.origin,
);
