// What was done and who decided it, read from the records that already exist: this browser's runs and document checks and,
// with `fabric open`, the team's jobs (packages/harness) and the board's tasks. Nothing is copied: each one keeps its own.
import { useEffect, useRef, useState } from "react";
import { verifyChain, type ExecEvent } from "@fabric/exec";
import { call, token, type Row as Task } from "./Board.tsx";
import { ask, STATUS, type Job } from "./Crew.tsx";
import { usage } from "./Documents.tsx";
import { resultOf, type ExecutionRecord } from "./executions.ts";
import { askOf } from "./Quick.tsx";
import type { SavedReview } from "./store.ts";
import { Deep } from "./Tool.tsx";
import { workspace } from "./workspace.ts";

type Row = { at: string; who: string; what: string };
const CHOICE: Record<string, string> = { APPROVED: "Approved", REJECTED: "Rejected", NEEDS_REVISION: "Asked for changes on" };
const eventsOf = (r: ExecutionRecord) => r.receipt?.events ?? r.events;

const short = (text: unknown) => { const t = String(text).replace(/\s+/g, " "); return t.length > 120 ? t.slice(0, 120) + "…" : t; };

export function activity(runs: ExecutionRecord[], reviews: SavedReview[], jobs: Job[], tasks: Task[]): { rows: Row[]; use: { calls: number; prompt_tokens: number | null; completion_tokens: number | null; usd: number | null }; unknown: number } {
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
  for (const j of jobs) {
    const about = `"${short(j.goal)}"`, agent = new Map<unknown, string>();
    for (const { type, at, data } of j.events) {
      if (data.kind === "delegation") {
        agent.set(data.step, String(data.to));
        rows.push(data.parent ? { at, who: String(data.from), what: `Gave work to ${data.to}: ${short(data.task)}` } : { at, who: "You", what: `Asked the team ${about}` });
      } else if (type === "output") {
        rows.push({ at, who: agent.get(data.step)!, what: `${data.step === "1" ? "Answered" : "Finished its part of"} ${about}` });
        for (const fact of data.remembered as string[]) rows.push({ at, who: agent.get(data.step)!, what: `Told the team to remember: ${fact}` });
      } else if (type === "validation") rows.push({ at, who: "Fabric", what: `Did not accept a step of ${agent.get(data.step)}: ${data.refused}` });
      else if (type === "state" && data.status !== "RUNNING") rows.push({ at, who: "Fabric", what: `${STATUS[data.status as Job["status"]]}: ${about}` });
    }
    read(j.events, about);
  }
  for (const { id, task, work, review } of tasks) {
    const about = `the task "${short(task?.goal ?? id)}"`;
    if (task) rows.push({ at: task.at, who: task.by, what: `Added ${about}` });
    for (const [run, did] of [[work, "Ran the check of"], [review, "Ran the check again for"]] as const)
      if (run) rows.push({ at: run.created_at, who: run.author?.agent ?? "An agent", what: `${did} ${about}: ${run.result.verdict}` });
  }
  // Only what was spent here: a file from someone else was paid by its author.
  const calls = [...jobs.flatMap((j) => j.events), ...runs.filter((r) => !r.imported).flatMap(eventsOf), ...reviews.filter((x) => !x.imported).flatMap((x) => x.review.events)].filter((e) => e.type === "operation" && e.data.kind === "model_call").map((e) => e.data);
  const sum = (k: string) => { const known = calls.filter((c) => typeof c[k] === "number"); return known.length ? known.reduce((n, c) => n + (c[k] as number), 0) : null; };
  const usd = calls.some((c) => typeof c.usd !== "number") ? sum("usd") || null : sum("usd"); // nothing known is not "no cost"
  return { rows: rows.reverse().sort((a, b) => b.at.localeCompare(a.at)), use: { calls: calls.length, prompt_tokens: sum("prompt_tokens"), completion_tokens: sum("completion_tokens"), usd }, unknown: calls.filter((c) => typeof c.prompt_tokens !== "number" || typeof c.usd !== "number").length };
}

const SHOWN = 100;
export function Activity({ saved }: { saved: unknown }) {
  const [a, setA] = useState<ReturnType<typeof activity> | null>(null);
  const [problem, setProblem] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const here = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const load = async () => {
      try {
        const missing: string[] = [];
        // One source that does not answer must not hide the others, and the page says so.
        const other = <T,>(name: string, read: Promise<T[]>) => read.catch((e) => { missing.push(`The record of ${name} could not be read: ${e.message}`); return [] as T[]; });
        const [runs, w, jobs, tasks] = await Promise.all([workspace.listExecutions(), workspace.info(),
          token ? other("the team", ask<Job[]>("history")) : [], token ? other("the board", call().then((b): Task[] => b.tasks)) : []]);
        // This page's own check of what Python wrote. The board's files are checked by the command, which says "problem".
        for (const j of jobs) if ((await verifyChain(j.events, j.id)).length) missing.push(`The record of "${short(j.goal)}" was changed after it was written.`);
        for (const t of tasks) if (t.state === "problem") missing.push(`The task ${t.id} has a problem: ${t.note}.`);
        setA(activity(runs, w?.reviews ?? [], jobs, tasks)); setWarnings(missing); setProblem("");
      } catch (e) { setProblem((e as Error).message); }
    };
    void load();
    // Agents in a terminal add to the board without telling this page: opening the tool reads again.
    const opened = (e: Event) => { if ((e.target as HTMLDetailsElement).open && here.current && (e.target as Node).contains(here.current) && !here.current.contains(e.target as Node)) void load(); };
    document.addEventListener("toggle", opened, true);
    return () => document.removeEventListener("toggle", opened, true);
  }, [saved]);
  if (problem) return <p className="warn" role="alert">The record could not be read: {problem}</p>;
  return <div ref={here}>{warnings.map((w) => <p key={w} className="warn" role="alert">{w}</p>)}{!a?.rows.length ? <p className="note">Nothing was done yet.</p> : (
    <div id="activity">
      <h3>What you used</h3>
      <p id="activity-use">{a.use.calls} model call{a.use.calls === 1 ? "" : "s"} in what is listed here: {usage(a.use)}.{a.unknown > 0 && ` For ${a.unknown} of them the tokens or the cost are not known, so the total can be higher.`}</p>
      <h3>What was done, and who decided</h3>
      <ul className="log">{a.rows.slice(0, 8).map((r, i) => <li key={i}><strong>{r.who}</strong> · {r.what} · <span className="note">{new Date(r.at).toLocaleString()}</span></li>)}</ul>
      {a.rows.length > 8 && <Deep title={`Earlier steps (${Math.min(a.rows.length, SHOWN) - 8})`}><ul className="log">{a.rows.slice(8, SHOWN).map((r, i) => <li key={i}><strong>{r.who}</strong> · {r.what} · <span className="note">{new Date(r.at).toLocaleString()}</span></li>)}</ul>{a.rows.length > SHOWN && <p className="note">Only the last {SHOWN} are shown.{!token && " A backup has them all."}</p>}</Deep>}
      {token && <p className="note">Coding agents write their own names. A name here is not proof of who did it.</p>}
    </div>
  )}</div>;
}
