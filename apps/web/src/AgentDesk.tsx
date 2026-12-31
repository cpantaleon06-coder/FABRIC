import { useState } from "react";
import type { ExecutionRecord } from "./executions.ts";
import { handoff } from "./handoff.ts";
import { Deep } from "./Tool.tsx";
import { resultOf } from "./Workbench.tsx";

function describe(r: ExecutionRecord) {
  const events = r.receipt?.events ?? r.events;
  const calls = events.filter(e => e.type === "operation" && e.data.kind === "remote_agent");
  const permissions = events.filter(e => e.type === "consent");
  const review = r.receipt?.verification.human_review;
  const linked = Array.isArray(r.verification?.validations) ? r.verification.validations.find(v => v?.validator_id === "fabric.web.ostrava" && v.version === "2")?.result : undefined;
  const next = !r.completed_at || r.status === "OUTCOME_UNKNOWN" || calls.some(e => e.data.outcome === "unknown")
    ? "Check with the other site before you try again. It may still be working."
    : permissions.some(e => e.data.decision === "decline") ? "You did not allow it, so nothing was sent."
    : calls.some(e => e.data.outcome !== "confirmed") || r.status !== "COMPLETED" || r.verification?.technical_status === "VERIFICATION_FAILED"
    ? "Something failed. Do not use this answer yet."
    : !calls.length ? "The other site was not asked."
    : !r.receipt ? "There is no proof of this run."
    : review === "REJECTED" ? "A person rejected this answer."
    : review !== "APPROVED" ? "Open it, and say if you agree."
    : "A person approved it. Check its receipt before you rely on it.";
  return {r, calls, permissions, next, linked};
}

export function AgentDesk({rows, busy, open, prepare}: {
  rows: ExecutionRecord[]; busy: boolean; open: (r: ExecutionRecord) => void; prepare: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const cases = rows.filter(r => r.runtime?.id === "oaw-browser" || (!r.runtime && r.exam_id === handoff.id))
    .map(describe).filter(x => x.calls.length || x.permissions.length || x.r.exam_id === handoff.id);
  const visible = cases.filter(({r,calls}) => filter === "all" || (filter === "unknown"
    ? !r.completed_at || r.status === "OUTCOME_UNKNOWN" || calls.some(c => c.data.outcome === "unknown")
    : r.receipt?.verification.human_review === "NOT_REVIEWED"));
  return <div className="agent-desk" id="handoffs">
    <p>The shop does not know how long part LM-330 takes to arrive, but its supplier, Ostrava Belts, does. You decide if the agent can ask.</p>
    <div className="actions">
      <button disabled={busy} onClick={prepare}>Prepare the question</button>
      {!!cases.length && <label>Show <select value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All ({cases.length})</option>
        <option value="unknown">Not finished</option>
        <option value="review">Waiting for your review</option>
      </select></label>}
    </div>
    {!visible.length && <p className="note">{cases.length ? "None." : "Nothing is sent until you run it."}</p>}
    {visible.map(({r,calls,permissions,next,linked}) => <article key={r.execution_id}>
      <p><span className={`verdict ${resultOf(r)[0]}`}>{resultOf(r)[1]}</span> {new Date(r.created_at).toLocaleString()}{r.imported && ", from a backup"}</p>
      <p>{next}</p>
      <button className="ghost" disabled={busy} onClick={() => open(r)} aria-label={`Open run ${r.execution_id.slice(0,8)}`}>Open</button>
      <Deep>
      <p>{r.network || "Network unresolved"} · {r.exam_id} · {r.execution_id}</p>
      <div className="handoff-grid">
        <div><b>Permission</b>{permissions.map(e => <div key={e.hash}>{String(e.data.origin)} · {String(e.data.decision)}</div>)}{!permissions.length && <div>Not recorded</div>}</div>
        <div><b>Partner operations</b>{calls.map(e => <div key={e.hash}>{String(e.data.target).split(/[?#]/)[0]} · {String(e.data.outcome)}</div>)}{!calls.length && <div>None recorded</div>}</div>
        <div><b>Evidence</b>{r.exam_id === handoff.id && <div>Catalog link · {linked === "PASS" ? "Reported match" : "Unconfirmed"}</div>}<div>{r.completed_at ? r.status : "Unfinished"}</div><div>{r.verification?.technical_status ?? "Not verified"}</div><div>Human · {r.receipt?.verification.human_review ?? "No receipt"}</div></div>
      </div>
      </Deep>
    </article>)}
    {!!cases.length && <p className="note">These are your own records. The other site did not sign them.</p>}
  </div>;
}
