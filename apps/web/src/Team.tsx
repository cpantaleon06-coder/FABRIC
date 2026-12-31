// The agent team: one goal, three agents at work together, and the check of what they say, as a
// graph the visitor can open node by node. All decisions are in @fabric/exec (coordinator.ts).
import {
  assessTeam, buildTeamReport, directRuntime, keyIdOf, newTeam, publicKeyOf, runTeam, RuntimeRegistry, signReceipt, verifyReceipt, verifyTeamReport,
  type Assessment, type Attempt, type LifecycleRun, type Receipt, type ReceiptCheck, type TeamSession, type TeamTask,
} from "@fabric/exec";
import { useEffect, useMemo, useRef, useState } from "react";
import { download } from "./download.ts";
import { toRecord } from "./executions.ts";
import { gate } from "./gate.ts";
import { QUOTE, quoteText } from "./team-case.ts";
import { modelDestination, workspace } from "./workspace.ts";
import { euros } from "./Quick.tsx";
import { Deep, Tool } from "./Tool.tsx";

const BUDGET = 24;
const WHY: Record<Attempt["why"], string> = { plan: "The plan", resumed: "Taken up again after a stop", review: "Review of a discrepancy", reassigned: "Reassigned: the agent before gave no usable answer", person: "Reassigned by you" };
const STATUS: Record<Assessment["status"], string> = {
  NOT_STARTED: "Not started.", VERIFIED: "Every fact is confirmed by the shop's data.", INCOMPLETE: "Not finished. Resume to go on: what is done is kept.",
  OUT_OF_BUDGET: "The team ran out of tries. Start again with more in Technical details.", NEEDS_A_PERSON: "Something is still open. Click the agent in red and choose who does its job.",
};
const TONE: Partial<Record<Assessment["status"], string>> = { VERIFIED: "pass", OUT_OF_BUDGET: "fail", NEEDS_A_PERSON: "cannot", INCOMPLETE: "cannot" };
// The team in the words of the page; the plan and its networks keep their own names.
const AGENT: Record<string, string> = { kestrel_finance: "Price agent", kestrel_legal: "Returns agent", kestrel_research: "Stock agent", fabric_desk: "Backup agent" };
const JOB: Record<string, string> = { finance: "Work out the price of one and of all 12.", legal: "Find out if the part can be returned.", research: "Find the price, the supplier and how many are left." };
const FACT: Record<string, string> = { unit_price_cents: "Price of one", total_cents: "Price of all 12", return_days: "Days to return it", opened_seal_returnable: "Can be returned once opened", supplier: "Supplier", stock: "In stock" };
const RESULT = { CONFIRMED: ["pass", "Correct"], DISPUTED: ["fail", "Wrong"], MISSING: ["none", "No answer yet"] } as const;
const value = (name: string, v: unknown) => (name.endsWith("_cents") && typeof v === "number" ? euros(v) : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
type Look = "" | "busy" | "pass" | "fail" | "cannot";
const [LEFT, LEAD, AGENTS, CHECK, ASK, RIGHT] = [75, 240, 420, 605, 775, 935];
const ROWS: Record<string, number> = { finance: 70, legal: 200, research: 330 };

export function Team({ engine, startupFailed, onSaved }: { engine: any; startupFailed: boolean; onSaved: () => void }) {
  const base = new URL("./", document.baseURI).href;
  const registry = useMemo(() => { const r = new RuntimeRegistry(); r.register(directRuntime({ origin: base, fetch: gate.fetch })); return r; }, [base]);
  const [session, setSession] = useState<TeamSession | null>(null);
  const [receipts, setReceipts] = useState<Map<string, Receipt>>(new Map());
  const [budget, setBudget] = useState(BUDGET);
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState("");
  const [to, setTo] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [checked, setChecked] = useState<(ReceiptCheck & { name: string }) | null>(null);
  const stop = useRef<AbortController | null>(null);

  // What this workspace holds: the session, and those of its receipts that still check.
  async function load() {
    const s = (await workspace.info())?.team ?? null;
    const held = new Map<string, Receipt>();
    for (const a of s?.attempts ?? []) {
      const r = a.execution_id ? (await workspace.getExecution(a.execution_id))?.receipt : null;
      if (r && (await verifyReceipt(r)).valid) held.set(r.execution_id, r);
    }
    return { s, held };
  }
  const show = ({ s, held }: Awaited<ReturnType<typeof load>>) => { setSession(s); setReceipts(held); if (s) setBudget(s.budget); };
  useEffect(() => { load().then(show).catch((err) => setProblem(err.message)); }, []);

  async function record(run: LifecycleRun, task: TeamTask, network: string, ended: boolean): Promise<Receipt | null> {
    const at = new Date().toISOString();
    const receipt = run.receipt && (await workspace.signingKey().then((k) => signReceipt(run.receipt!, k)).catch(() => run.receipt));
    const created_at = run.log.events[0]?.at ?? at;
    await workspace.putExecution(toRecord({ ...run, receipt }, { exam_id: `Team: ${AGENT[network] ?? task.title}`, manifest_url: base + "agent-manifest.json", network, created_at, completed_at: ended ? at : null }));
    return receipt;
  }

  async function go(fresh: boolean, assign?: { task: string; network: string }) {
    setProblem(null);
    setRunning(true);
    stop.current = new AbortController();
    try {
      // One tab at a time: two would spend the same budget twice.
      await navigator.locks.request(`fabric-team-${workspace.id}`, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error("this workspace's team is running in another tab");
        const { s, held } = fresh ? { s: null, held: new Map<string, Receipt>() } : await load();
        const mine = s ?? newTeam(QUOTE, budget);
        await runTeam({
          plan: QUOTE, session: mine, receipts: held, manifestUrl: base + "agent-manifest.json", registry, runtimeId: "fabric-direct", initiatingOrigin: location.origin, fetch: gate.fetch, signal: stop.current!.signal, assign, record,
          credentials: engine?.byokKey && engine.byokKey !== "demo" ? { key: engine.byokKey, router: engine.routerOverride, model: engine.modelOverride } : undefined,
          save: async (now) => { await workspace.saveTeam(now); setSession(now); setReceipts(new Map(held)); },
        });
      });
    } catch (err) {
      setProblem(`The team stopped: ${(err as Error).message}`);
    } finally {
      setRunning(false);
      onSaved(); // once per run of the team: the list reads every saved receipt
    }
  }

  async function saveReport() {
    const keys = await workspace.signingKey().catch(() => undefined); // without storage the report stays unsigned
    download(`team-report-${session!.id.slice(0, 8)}.json`, await buildTeamReport(QUOTE, session!, receipts, keys));
  }
  async function checkReport(file: File) {
    let data: unknown = null;
    try { data = JSON.parse(await file.text()); } catch { /* the check says it is not a report */ }
    const mine = await workspace.signingKey().then((k) => publicKeyOf(k.publicKey)).then(keyIdOf).catch(() => null);
    setChecked({ name: file.name, ...(await verifyTeamReport(data, { trustedKeys: mine ? [mine] : [] })) });
  }

  const outdated = !!session && (session.plan.id !== QUOTE.id || session.plan.version !== QUOTE.version);
  const s = outdated ? null : session;
  const a = s && assessTeam(QUOTE, s, receipts);
  const attempts = s?.attempts ?? [];
  const busy = (x: Attempt) => running && x.status === "RUNNING";
  const ofTask = (id: string) => attempts.filter((x) => x.task === id);
  const reviews = attempts.filter((x) => x.network === QUOTE.reviewer);
  const verified = a?.status === "VERIFIED";
  const found = a?.discrepancies ?? [];
  const unsolved = found.filter((d) => !d.resolved);
  const checkedFacts = a?.facts.filter((f) => f.said.length) ?? [];
  const canRun = engine?.publisherFundedLLM || (!!engine?.byokKey && engine.byokKey !== "demo");
  const started = attempts.length > 0;
  const budgetOk = Number.isInteger(budget) && budget >= 2 && budget <= 60;

  const agentLook = (id: string): [string, Look] => {
    const mine = ofTask(id).filter((x) => x.network !== QUOTE.reviewer);
    const last = mine.at(-1);
    if (!last) return ["Waiting", ""];
    if (busy(last)) return ["Working", "busy"];
    if (last.status === "RUNNING" || last.status === "INTERRUPTED") return ["Stopped", "cannot"];
    const wrong = found.some((d) => d.execution_id === last.execution_id);
    return wrong ? [receipts.get(last.execution_id!)?.outcome.status === "COMPLETED" ? "Not confirmed" : "No answer", "fail"] : ["Confirmed", "pass"];
  };
  const nodes: { id: string; x: number; y: number; name: string; state: string; look: Look }[] = [
    { id: "workspace", x: LEFT, y: 200, name: "Saved work", state: started ? "Saved" : "Nothing yet", look: "" },
    { id: "coordinator", x: LEAD, y: 200, name: "Fabric", state: started ? "Shared the job" : "Shares the job", look: running ? "busy" : "" },
    ...QUOTE.tasks.map((t) => { const [state, look] = agentLook(t.id); return { id: t.id, x: AGENTS, y: ROWS[t.id], name: AGENT[t.network], state, look }; }),
    { id: "evidence", x: CHECK, y: 200, name: "Fact check", state: a?.facts.length ? `${a.facts.filter((f) => f.status === "CONFIRMED").length} of ${a.facts.length} correct` : "Waiting", look: verified ? "pass" : checkedFacts.some((f) => f.status === "DISPUTED") ? "fail" : "" },
    { id: "discrepancies", x: ASK, y: 200, name: "Any mistakes?", state: !checkedFacts.length && !found.length ? "Waiting" : unsolved.length ? `${unsolved.length} open` : found.length ? `${found.length} fixed` : "None", look: unsolved.length ? "fail" : verified ? "pass" : "" },
    { id: "review", x: RIGHT, y: 70, name: "Backup agent", state: reviews.some(busy) ? "Working" : reviews.length ? "Did it again" : "Not needed yet", look: reviews.some(busy) ? "busy" : reviews.length ? (reviews.some((r) => unsolved.some((d) => d.execution_id === r.execution_id)) ? "fail" : "pass") : "" },
    { id: "report", x: RIGHT, y: 330, name: "Final report", state: verified ? "Ready" : started ? "Not ready" : "Waiting", look: verified ? "pass" : "" },
    { id: "you", x: LEFT, y: 330, name: "You", state: a?.status === "NEEDS_A_PERSON" ? "Your decision" : verified ? "Read the answer" : "Set the goal", look: a?.status === "NEEDS_A_PERSON" ? "cannot" : "" },
  ];
  const line = (d: string, used: boolean, live = false) => <path key={d} d={d} className={live ? "used busy" : used ? "used" : ""} markerEnd={`url(#team-arrow${used || live ? "-used" : ""})`} />;
  const lines = [
    line(`M${LEFT} 296 V234`, started), line(`M142 200 H169`, started),
    ...QUOTE.tasks.flatMap(({ id }) => {
      const mine = ofTask(id).filter((x) => x.network !== QUOTE.reviewer);
      return [line(`M307 200 H330 V${ROWS[id]} H349`, mine.length > 0, mine.some(busy)), line(`M487 ${ROWS[id]} H512 V200 H534`, mine.some((x) => x.execution_id && receipts.has(x.execution_id)))];
    }),
    line("M672 200 H704", checkedFacts.length > 0 || found.length > 0),
    line(`M${ASK} 168 V70 H864`, reviews.length > 0, reviews.some(busy)), line(`M${RIGHT} 38 V14 H${CHECK} V166`, reviews.some((x) => x.execution_id && receipts.has(x.execution_id))),
    line(`M${ASK} 232 V330 H864`, verified), line(`M${RIGHT} 362 V420 H${LEFT} V364`, verified),
  ];

  const task = QUOTE.tasks.find((t) => t.id === open);
  const history = task ? ofTask(task.id) : open === "review" ? reviews : open === "coordinator" ? attempts : [];
  const networks = [...new Set([...QUOTE.tasks.map((t) => t.network), QUOTE.reviewer])];

  return (
    <Tool id="team" title="Agent team" about="Three agents share one job. Fabric checks every fact.">
      <p>
        <strong>The job: price 12 units of part FX-209, and say if they can be returned.</strong> Fabric compares each answer with the
        shop's data. If one is wrong, a backup agent does that part again.
      </p>
      <div className="actions">
        {running ? <button onClick={() => stop.current?.abort()}>Stop the team</button>
          : a?.status === "INCOMPLETE" ? <button disabled={!engine} onClick={() => go(false)}>Resume the team</button>
          : !started && <button disabled={!engine || !budgetOk} onClick={() => go(true)}>Start the team</button>}
        {started && !running && <button className="ghost" onClick={() => { setSession(null); setReceipts(new Map()); setChecked(null); }}>Start again</button>}
      </div>
      {!budgetOk && <p className="warn" role="alert">Choose from 2 to 60 tries in Technical details.</p>}
      {engine ? <p className="note">The job and the shop's data go to {modelDestination(engine)}.{!canRun && " Add your AI provider key in AI model settings first."}</p>
        : <p className="note" role="status">{startupFailed ? "The assistant could not load. Reload this page to try again." : "Connecting to the assistant before the team can start…"}</p>}
      {outdated && <p className="note">Your last team did an older job. Its runs are still in Run and verify.</p>}
      {problem && <p className="warn" role="alert">{problem}</p>}
      <p id="team-status" role="status" className={(!running && a && TONE[a.status]) || ""}>{running ? "The team is working." : a ? STATUS[a.status] : STATUS.NOT_STARTED}</p>
      {verified && <p id="team-answer">{quoteText(s!.source!)}</p>}

      <div className="table-scroll board" tabIndex={0} role="group" aria-label="The team, step by step. Pick a step to see what happened.">
        <div className="graph">
          <svg viewBox="0 0 1010 440" aria-hidden="true">
            <defs><marker id="team-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L6 4 L1 7" /></marker>
              <marker id="team-arrow-used" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path className="tip" d="M0 0.5 L7 4 L0 7.5 Z" /></marker></defs>
            {lines}
            <text x={ASK + 10} y={62}>Yes</text><text x={ASK + 10} y={322}>No</text>
          </svg>
          {nodes.map((n) => (
            <button key={n.id} type="button" className={n.look} aria-pressed={open === n.id} aria-controls={open === n.id ? "team-detail" : undefined} style={{ left: `${n.x / 10.1}%`, top: `${n.y / 4.4}%` }} onClick={() => { setOpen(open === n.id ? "" : n.id); setTo(""); }}>
              {n.name}<small>{n.state}</small>
            </button>
          ))}
        </div>
      </div>

      {!open ? <p className="note" id="team-hint">Click a step to see what happened.</p> : (
      <div className="cell" id="team-detail" aria-live="polite">
        <h3>{nodes.find((n) => n.id === open)!.name}</h3>
        {open === "you" && <p>You start the team and read the answer. If the agents cannot settle something, you decide.</p>}
        {open === "workspace" && <p>Each step is saved in this browser. If you close the page, come back and resume.</p>}
        {open === "coordinator" && <p>Fabric gives each agent its part. This is fixed code, not an AI.</p>}
        {open === "review" && <p>Another agent that does a part again when the first one gets it wrong. Its answer is checked too.</p>}
        {task && <p><strong>Its job:</strong> {JOB[task.id]}</p>}
        {open === "evidence" && <p>Fabric reads the shop's data and compares it with each answer. No AI decides.</p>}
        {(open === "evidence" || open === "report") && a && a.facts.length > 0 && (
          <div className="table-scroll"><table className="scores" id="team-facts">
            <thead><tr><th scope="col">Fact</th><th scope="col">The shop's data</th><th scope="col">The agents said</th><th scope="col">Result</th></tr></thead>
            <tbody>{a.facts.map((f) => <tr key={f.name}><td>{FACT[f.name] ?? f.name}</td><td>{value(f.name, f.source)}</td><td>{[...new Set(f.said.map((x) => value(f.name, x.value)))].join(" / ") || "Nothing yet"}</td><td><span className={`verdict ${RESULT[f.status][0]}`}>{RESULT[f.status][1]}</span></td></tr>)}</tbody>
          </table></div>
        )}
        {open === "discrepancies" && (found.length ? (
          <>
            <ul>{found.map((d, i) => <li key={i}><strong>{AGENT[d.network] ?? d.network}</strong>: its answer was not confirmed. {d.resolved ? "Fixed: another try was correct." : "Still open."}</li>)}</ul>
            <Deep><ul>{found.map((d, i) => <li key={i}><code>{d.network}</code>: {d.problem}.</li>)}</ul></Deep>
          </>
        ) : <p>{checkedFacts.length ? "None. The agents said what the shop's data says." : "Nothing to compare yet."}</p>)}
        {open === "report" && <p>One file with the answer and its proof. Anyone who gets it can check it again.</p>}
        {(task || history.length > 0) && (
          <Deep>
            {open === "coordinator" && a && <p>Used or lost: {a.spent} of {s!.budget} model calls. Calls are set aside for each agent before it starts, so the team cannot pass its budget.</p>}
            {task && <p>Network <code>{task.network}</code>. Its task: <q>{task.prompt}</q></p>}
            {history.length > 0 && <div className="table-scroll"><table className="scores">
              <thead><tr><th scope="col">Task</th><th scope="col">Agent</th><th scope="col">Why</th><th scope="col">Calls</th><th scope="col">Run</th><th scope="col"></th></tr></thead>
              <tbody>{history.map((x, i) => {
                const r = x.execution_id ? receipts.get(x.execution_id) : undefined;
                return <tr key={i}><td>{x.task}</td><td>{x.network}</td><td>{WHY[x.why]}</td><td>{x.used ?? "not known"} of {x.granted}</td><td>{busy(x) ? "Working" : x.status === "RUNNING" ? "INTERRUPTED" : x.status}{r && <div className="note">{r.verification.technical_status}{r.errors.length > 0 && `, ${r.errors.join(", ")}`}</div>}</td>
                  <td>{r && <button className="ghost" onClick={() => download(`receipt-${r.execution_id}.json`, r)} aria-label={`Download the receipt of ${x.network} for ${x.task}`}>Receipt</button>}</td></tr>;
              })}</tbody>
            </table></div>}
          </Deep>
        )}
        {task && started && a && !a.done.includes(task.id) && !running && (
          <div className="actions">
            <label htmlFor="team-assign">Who should do it?</label>
            <select id="team-assign" value={to || QUOTE.reviewer} onChange={(e) => setTo(e.target.value)}>{networks.map((n) => <option key={n} value={n}>{AGENT[n] ?? n}</option>)}</select>
            <button className="ghost" disabled={!engine || s!.budget - a.spent < 2} onClick={() => go(false, { task: task.id, network: to || QUOTE.reviewer })}>Do it again</button>
            {s!.budget - a.spent < 2 && <span className="note">The team has no tries left. Start again.</span>}
          </div>
        )}
        {open === "report" && started && !running && <div className="actions"><button onClick={() => saveReport().catch((err) => setProblem(err.message))}>Download the report</button>{!verified && <span className="note">It will say that the answer is not confirmed.</span>}</div>}
      </div>
      )}

      <Deep>
        <div className="actions">
          <label htmlFor="team-budget">Tries the team can use (model calls)</label>
          <input id="team-budget" type="number" min={2} max={60} step={1} value={budget} disabled={running || started} onChange={(e) => setBudget(e.target.valueAsNumber)} />
        </div>
        <div className="actions">
          <label htmlFor="team-file">Check a team report</label>
          <input id="team-file" type="file" accept="application/json,.json" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) checkReport(file); }} />
        </div>
        {checked && (
          <div className="cell" id="team-check" role="status">
            <p><strong>{checked.name}</strong>: <span className={`verdict ${checked.valid ? "pass" : "fail"}`}>{checked.valid ? "Consistent" : "Problems found"}</span></p>
            {checked.problems.length > 0 && <ul className="warn">{checked.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
            <ul className="note">{checked.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        )}
      </Deep>
    </Tool>
  );
}
