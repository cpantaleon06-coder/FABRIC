import { useState } from "react";
import type { ExecutionRecord } from "./executions.ts";
import { handoff } from "./handoff.ts";

function describe(r: ExecutionRecord) {
  const events = r.receipt?.events ?? r.events;
  const calls = events.filter(e => e.type === "operation" && e.data.kind === "remote_agent");
  const permissions = events.filter(e => e.type === "consent");
  const review = r.receipt?.verification.human_review;
  const linked = Array.isArray(r.verification?.validations) ? r.verification.validations.find(v => v?.validator_id === "fabric.web.ostrava" && v.version === "2")?.result : undefined;
  const next = !r.completed_at || r.status === "OUTCOME_UNKNOWN" || calls.some(e => e.data.outcome === "unknown")
    ? "Check the other site before retrying. Work may still be running."
    : permissions.some(e => e.data.decision === "decline") ? "Permission declined. Leave the request stopped."
    : calls.some(e => e.data.outcome !== "confirmed") || r.status !== "COMPLETED" || r.verification?.technical_status === "VERIFICATION_FAILED"
    ? "Inspect the failure before using the answer."
    : !calls.length ? "No partner operation recorded. Check the selected network."
    : !r.receipt ? "No receipt. Inspect the log."
    : review === "REJECTED" ? "Review the rejection before using the result."
    : review !== "APPROVED" ? "Review the evidence and record a decision."
    : "Check the receipt and its signer before relying on this result.";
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
  return <section className="agent-desk" id="handoffs" aria-label="Web agent handoffs">
    <h2>Web agent handoffs</h2>
    <p>Ask Kestrel Parts to check LM-330 with Ostrava Belts. The browser loads the partner’s agent and runs it here. You decide whether to allow contact.</p>
    <div className="actions">
      <button disabled={busy} onClick={prepare}>Prepare LM-330 check</button>
      <label>Show <select value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All handoffs ({cases.length})</option>
        <option value="unknown">Unresolved execution</option>
        <option value="review">Awaiting human review</option>
      </select></label>
    </div>
    {!visible.length && <p className="note">{cases.length ? "No matches." : "No handoffs recorded here. Preparation selects the web exercise without running it. Assistant chats are separate."}</p>}
    {visible.map(({r,calls,permissions,next,linked}) => <article key={r.execution_id}>
      <header><strong>{r.network || "Network unresolved"} · {r.exam_id}</strong> · {new Date(r.created_at).toLocaleString()} {r.imported && " · Imported record"}</header>
      <div className="handoff-grid">
        <div><b>Permission</b>{permissions.map(e => <div key={e.hash}>{String(e.data.origin)} · {String(e.data.decision)}</div>)}{!permissions.length && <div>Not recorded</div>}</div>
        <div><b>Partner operations</b>{calls.map(e => <div key={e.hash}>{String(e.data.target).split(/[?#]/)[0]} · {String(e.data.outcome)}</div>)}{!calls.length && <div>None recorded</div>}</div>
        <div><b>Evidence</b>{r.exam_id === handoff.id && <div>Catalog link · {linked === "PASS" ? "Reported match" : "Unconfirmed"}</div>}<div>{r.completed_at ? r.status : "Unfinished"}</div><div>{r.verification?.technical_status ?? "Not verified"}</div><div>Human · {r.receipt?.verification.human_review ?? "No receipt"}</div></div>
      </div>
      <div className="actions"><button className="ghost" disabled={busy} onClick={() => open(r)}>Inspect {r.execution_id.slice(0,8)}</button>{next}</div>
    </article>)}
    {!!cases.length && <p className="note">These are local records, not attestations from the partner. Inspect a run to check its receipt.</p>}
  </section>;
}
