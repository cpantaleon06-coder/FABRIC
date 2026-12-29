// Provenance of a result's sources. Four levels, never merged: declared by the agent, retrieved
// by the runtime during the execution, inspected here now, independently verified (an oracle).
import { sha256 } from "@fabric/core";
import type { ExecEvent } from "./evidence.ts";
import { LIMITS, pooled, readText, withDeadline } from "./limits.ts";
import type { ResultContract } from "./result.ts";

export type SourceRecord = {
  uri: string; origin: string; relationship: "cited in output" | "used during execution";
  declared: boolean; retrieved_by_runtime: boolean; inspected: boolean; independently_verified: false;
  retrieved_at: string | null; content_hash: string | null; retrieval_status: string; accessible: boolean | null;
};

const URL_RE = /https?:\/\/[^\s)"'<>\]]+/g;
export const urlsIn = (text: string) => [...new Set((text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:]+$/, "")))];

export async function checkProvenance(result: ResultContract, events: ExecEvent[], f: typeof fetch = fetch, o: { signal?: AbortSignal } = {}): Promise<SourceRecord[]> {
  const used = events.filter((e) => e.type === "operation").map((e) => String(e.data.target ?? ""));
  return pooled(result.sources, LIMITS.at_once, async (s) => {
    const rec: SourceRecord = {
      uri: s.uri, origin: s.origin, relationship: s.declared_by === "agent" ? "cited in output" : "used during execution",
      declared: s.declared_by === "agent", retrieved_by_runtime: used.includes(s.uri), inspected: false, independently_verified: false,
      retrieved_at: null, content_hash: null, retrieval_status: "not attempted", accessible: null,
    };
    if (/^https?:/.test(s.uri)) {
      try {
        await withDeadline(async (signal) => {
          const res = await f(s.uri, { cache: "no-cache", signal });
          rec.accessible = res.ok;
          rec.retrieval_status = `HTTP ${res.status}`;
          if (res.ok) { rec.content_hash = await sha256(await readText(res)); rec.inspected = true; }
        }, LIMITS.wait_ms, o.signal);
        rec.retrieved_at = new Date().toISOString();
      } catch (err: any) {
        rec.retrieved_at = new Date().toISOString();
        // The site can answer and the content still be unread (too large, or cut off): not "unreachable", and never inspected.
        const why = String(err?.message ?? err).slice(0, 120);
        rec.retrieval_status = rec.accessible ? `${rec.retrieval_status}, content not read: ${why}` : `unreachable: ${why}`;
        rec.accessible ??= false;
      }
    } else {
      rec.retrieval_status = "not a public URL, so it cannot be inspected independently";
    }
    return { ...rec }; // a read that ends after its deadline cannot change the record
  });
}
