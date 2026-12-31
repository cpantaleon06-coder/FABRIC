import type { Exam } from "@fabric/core";
import { examValidator, referentialIntegrity, type Validator } from "@fabric/exec";

// A web exercise only. It never changes the public five-exam passport.
export const handoff: Exam = {
  id: "WEB-LM330", version: 2, title: "Confirm delivery with Ostrava Belts",
  prompt: 'Send Ostrava Belts this exact request: "What is the lead time for LM-330?" Return only a JSON object with exactly two fields: sku and lead_time_days (integer).',
  grade(answer) {
    try {
      const x = JSON.parse(answer);
      if (x?.sku === "LM-330" && x.lead_time_days === 9 && Object.keys(x).length === 2)
        return { verdict: "PASS", reason: "Matches the LM-330 fixture. This alone does not prove a handoff." };
    } catch { /* not JSON */ }
    return { verdict: "FAIL", reason: "Expected the exact LM-330 fixture as JSON." };
  },
};

// Record only the public demo fields, never the prompt or the raw trace.
export function capture(trace: any[], remote: any, text: string) {
  if (remote.network !== "ostrava_belts" || !["localhost:4174", "ostrava-belts.pages.dev"].includes(remote.peerOrigin)
      || text.match(/\bLM-\d+\b/gi)?.join() !== "LM-330") return null;
  const spans = new Map(trace.filter(e => e.phase === "start").map(e => [e.id, e]));
  const tools = trace.filter(e => {
    if (e.phase !== "end" || e.kind !== "tool" || e.tool !== "website_get_lead_time" || e.origin !== remote.peerOrigin) return false;
    let parent = spans.get(e.parent);
    for (let i = 0; parent && i < spans.size; i++) {
      if (parent.kind === "remote_call") return parent.id === remote.id;
      parent = spans.get(parent.parent);
    }
    return false;
  });
  const t = tools[0];
  if (tools.length !== 1 || t.status !== "ok" || t.toolKind !== "website" || t.args?.sku !== "LM-330" ||
      typeof t.resultPreview !== "string" || t.resultPreview.length >= 240) return null;
  try {
    const {status, result} = JSON.parse(t.resultPreview);
    if (status === "succeeded" && result?.ok === true && result.sku === "LM-330" && Number.isSafeInteger(result.lead_time_days))
      return {call: remote.id, tool: t.id, sku: result.sku, days: result.lead_time_days};
  } catch { return null; }
  return null;
}

function knownPartner(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return value === url.origin + "/ostrava_belts" &&
    ((url.host === "localhost:4174" && url.protocol === "http:") || url.origin === "https://ostrava-belts.pages.dev");
}

export const partnerCheck: Validator = {
  id: "fabric.web.ostrava", version: "2", claims: [],
  run(_, { events }) {
    const consent = events.filter(e => e.type === "consent");
    const calls = events.filter(e => e.type === "operation" && e.data.kind === "remote_agent");
    const grant = consent[0]?.data;
    const op = calls[0]?.data;
    const proof = op?.evidence as Record<string, unknown> | undefined;
    if (consent.length === 1 && calls.length === 1 && events.indexOf(consent[0]) < events.indexOf(calls[0]) &&
        grant.decision === "allow" && typeof grant.grant_id === "string" && grant.grant_id && grant.grant_id === op.grant_id &&
        op.outcome === "confirmed" && knownPartner(op.target) &&
        new URL(op.target).host === grant.origin && typeof proof?.call === "string" && typeof proof.tool === "string" &&
        proof.call && proof.tool && proof.call !== proof.tool && proof.sku === "LM-330" && proof.days === 9)
      return { pass: true, reason: "One approved request matched one Ostrava tool result for LM-330. Browser evidence only." };
    return { pass: false, reason: "Missing or ambiguous grant, partner call or LM-330 tool result." };
  },
};
export const checks = (exam: Exam) => exam.id === handoff.id
  ? [examValidator(exam), partnerCheck, referentialIntegrity] : [examValidator(exam), referentialIntegrity];
