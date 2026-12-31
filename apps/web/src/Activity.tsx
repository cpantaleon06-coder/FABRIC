// What was done in this workspace and who decided it, read from the logs its runs and document checks already keep.
import { useEffect, useState } from "react";
import type { ExecEvent } from "@fabric/exec";
import { usage } from "./Documents.tsx";
import { resultOf, type ExecutionRecord } from "./executions.ts";
import { askOf } from "./Quick.tsx";
import type { SavedReview } from "./store.ts";
import { Deep } from "./Tool.tsx";
import { workspace } from "./workspace.ts";

type Row = { at: string; who: string; what: string };
const CHOICE: Record<string, string> = { APPROVED: "Approved", REJECTED: "Rejected", NEEDS_REVISION: "Asked for changes on" };
const eventsOf = (r: ExecutionRecord) => r.receipt?.events ?? r.events;

export function activity(runs: ExecutionRecord[], reviews: SavedReview[]): { rows: Row[]; use: { calls: number; prompt_tokens: number | null; completion_tokens: number | null; usd: number | null }; unknown: number } {
  const rows: Row[] = [];
  const read = (events: ExecEvent[], about: string, imported?: boolean) => {
    const person = imported ? "Its author" : "You";
    for (const { type, actor, at, data } of events) {
      const who = actor === "visitor" ? person : "Fabric";
      if (type === "consent") rows.push({ at, who, what: `${data.decision === "allow" ? "Allowed" : "Did not allow"} contact with ${data.origin} for ${about}${data.mode === "rule" ? ", as your rule says" : ""}` });
      else if (type === "review" && actor === "visitor") rows.push({ at, who, what: `${data.step === "conflict" ? (data.keep === null ? "Said a difference is not a problem in" : "Chose between two documents in") : CHOICE[String(data.decision)] ?? "Reviewed"} ${about}${data.note ? `: ${data.note}` : ""}` });
      else if (type === "error") rows.push({ at, who, what: `Problem in ${about}: ${data.description}` });
    }
  };
  for (const r of runs) {
    const about = `the test "${askOf(r.exam_id) ?? r.exam_id}"`;
    rows.push({ at: r.completed_at ?? r.created_at, who: "Fabric", what: `${resultOf(r)[1]}: ${about}` });
    read(eventsOf(r), about, r.imported);
  }
  for (const { review: r, imported } of reviews) {
    rows.push({ at: r.created_at, who: imported ? "Its author" : "You", what: `Asked "${r.question}" about ${r.documents.map((d) => d.name).join(", ")}` });
    read(r.events, `the check "${r.question}"`, imported);
  }
  // Only what was spent here: a file from someone else was paid by its author.
  const calls = [...runs.filter((r) => !r.imported).flatMap(eventsOf), ...reviews.filter((x) => !x.imported).flatMap((x) => x.review.events)].filter((e) => e.type === "operation" && e.data.kind === "model_call").map((e) => e.data);
  const sum = (k: string) => { const known = calls.filter((c) => typeof c[k] === "number"); return known.length ? known.reduce((n, c) => n + (c[k] as number), 0) : null; };
  const usd = calls.some((c) => typeof c.usd !== "number") ? sum("usd") || null : sum("usd"); // nothing known is not "no cost"
  return { rows: rows.sort((a, b) => b.at.localeCompare(a.at)), use: { calls: calls.length, prompt_tokens: sum("prompt_tokens"), completion_tokens: sum("completion_tokens"), usd }, unknown: calls.filter((c) => typeof c.prompt_tokens !== "number" || typeof c.usd !== "number").length };
}

const SHOWN = 100;
export function Activity({ saved }: { saved: unknown }) {
  const [a, setA] = useState<ReturnType<typeof activity> | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => { Promise.all([workspace.listExecutions(), workspace.info()]).then(([runs, w]) => { setA(activity(runs, w?.reviews ?? [])); setProblem(""); }).catch((e) => setProblem(e.message)); }, [saved]);
  if (problem) return <p className="warn" role="alert">The record could not be read: {problem}</p>;
  if (!a?.rows.length) return <p className="note">Nothing was done yet.</p>;
  return (
    <div id="activity">
      <h3>What you used</h3>
      <p id="activity-use">{a.use.calls} model call{a.use.calls === 1 ? "" : "s"} in your runs and document checks: {usage(a.use)}.{a.unknown > 0 && ` For ${a.unknown} of them the tokens or the cost are not known, so the total can be higher.`}</p>
      <h3>What was done, and who decided</h3>
      <ul className="log">{a.rows.slice(0, 8).map((r, i) => <li key={i}><strong>{r.who}</strong> · {r.what} · <span className="note">{new Date(r.at).toLocaleString()}</span></li>)}</ul>
      {a.rows.length > 8 && <Deep title={`Earlier steps (${Math.min(a.rows.length, SHOWN) - 8})`}><ul className="log">{a.rows.slice(8, SHOWN).map((r, i) => <li key={i}><strong>{r.who}</strong> · {r.what} · <span className="note">{new Date(r.at).toLocaleString()}</span></li>)}</ul>{a.rows.length > SHOWN && <p className="note">Only the last {SHOWN} are shown. A backup has them all.</p>}</Deep>}
    </div>
  );
}
