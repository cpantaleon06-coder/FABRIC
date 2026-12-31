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
import { Tool } from "./Tool.tsx";

const BUDGET = 24;
const WHY: Record<Attempt["why"], string> = { plan: "The plan", resumed: "Taken up again after a stop", review: "Review of a discrepancy", reassigned: "Reassigned: the agent before gave no usable answer", person: "Reassigned by you" };
const STATUS: Record<Assessment["status"], string> = {
  NOT_STARTED: "Not started.", VERIFIED: "Every fact is confirmed by the site's own record.", INCOMPLETE: "Not finished. Resume to go on: finished tasks are kept.",
  OUT_OF_BUDGET: "The shared budget is used up before every fact was confirmed.", NEEDS_A_PERSON: "Something is still open after the independent review. Open an agent and decide who takes its task.",
};
const TONE: Partial<Record<Assessment["status"], string>> = { VERIFIED: "pass", OUT_OF_BUDGET: "fail", NEEDS_A_PERSON: "cannot", INCOMPLETE: "cannot" };
type Look = "" | "busy" | "pass" | "fail" | "cannot";
const [LEFT, LEAD, AGENTS, CHECK, ASK, RIGHT] = [75, 240, 420, 605, 775, 935];
const ROWS: Record<string, number> = { finance: 70, legal: 200, research: 330 };
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

export function Team({ engine, startupFailed, onSaved }: { engine: any; startupFailed: boolean; onSaved: () => void }) {
  const base = new URL("./", document.baseURI).href;
  const registry = useMemo(() => { const r = new RuntimeRegistry(); r.register(directRuntime({ origin: base, fetch: gate.fetch })); return r; }, [base]);
  const [session, setSession] = useState<TeamSession | null>(null);
  const [receipts, setReceipts] = useState<Map<string, Receipt>>(new Map());
  const [budget, setBudget] = useState(BUDGET);
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState("coordinator");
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
    await workspace.putExecution(toRecord({ ...run, receipt }, { exam_id: `Team: ${task.title}`, manifest_url: base + "agent-manifest.json", network, created_at, completed_at: ended ? at : null }));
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

  const agentLook = (id: string): [string, Look] => {
    const mine = ofTask(id).filter((x) => x.network !== QUOTE.reviewer);
    const last = mine.at(-1);
    if (!last) return ["Waiting", ""];
    if (busy(last)) return ["Working", "busy"];
    if (last.status === "RUNNING" || last.status === "INTERRUPTED") return ["Interrupted", "cannot"];
    const wrong = found.some((d) => d.execution_id === last.execution_id);
    return wrong ? [receipts.get(last.execution_id!)?.outcome.status === "COMPLETED" ? "Not confirmed" : "No answer", "fail"] : ["Confirmed", "pass"];
  };
  const nodes: { id: string; x: number; y: number; name: string; state: string; look: Look }[] = [
    { id: "workspace", x: LEFT, y: 200, name: "Workspace", state: started ? "Session saved" : "No session yet", look: "" },
    { id: "coordinator", x: LEAD, y: 200, name: "Coordinator", state: a ? `${a.spent} of ${s!.budget} calls` : `${budget} calls to share`, look: running ? "busy" : "" },
    ...QUOTE.tasks.map((t) => { const [state, look] = agentLook(t.id); return { id: t.id, x: AGENTS, y: ROWS[t.id], name: `${t.title} agent`, state, look }; }),
    { id: "evidence", x: CHECK, y: 200, name: "Evidence check", state: a?.facts.length ? `${a.facts.filter((f) => f.status === "CONFIRMED").length} of ${a.facts.length} facts` : "Waiting", look: verified ? "pass" : checkedFacts.some((f) => f.status === "DISPUTED") ? "fail" : "" },
    { id: "discrepancies", x: ASK, y: 200, name: "Discrepancies?", state: !checkedFacts.length && !found.length ? "Waiting" : unsolved.length ? `${unsolved.length} open` : found.length ? `${found.length} resolved` : "None", look: unsolved.length ? "fail" : verified ? "pass" : "" },
    { id: "review", x: RIGHT, y: 70, name: "Independent review", state: reviews.some(busy) ? "Working" : reviews.length ? plural(reviews.length, "review") : "Not needed yet", look: reviews.some(busy) ? "busy" : reviews.length ? (reviews.some((r) => unsolved.some((d) => d.execution_id === r.execution_id)) ? "fail" : "pass") : "" },
    { id: "report", x: RIGHT, y: 330, name: "Verifiable report", state: verified ? "Ready" : started ? "Not verified" : "Waiting", look: verified ? "pass" : "" },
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
    <Tool id="team" title="Agent team" about="Three agents share one job, and code checks every fact.">
      <p>
        <strong>{QUOTE.goal}</strong> Three agents work at the same time, each with only the tools of its task. Fixed code hands out the
        work and checks every fact against the shop's own record. A fact that does not match goes to an independent reviewer.
      </p>
      <div className="actions">
        <label htmlFor="team-budget">Shared budget, in model calls</label>
        <input id="team-budget" type="number" min={2} max={60} step={1} value={budget} disabled={running || started} onChange={(e) => setBudget(e.target.valueAsNumber)} />
        {running ? <button onClick={() => stop.current?.abort()}>Stop the team</button>
          : a?.status === "INCOMPLETE" ? <button disabled={!engine} onClick={() => go(false)}>Resume the team</button>
          : !started && <button disabled={!engine || !(Number.isInteger(budget) && budget >= 2 && budget <= 60)} onClick={() => go(true)}>Start the team</button>}
        {started && !running && <button className="ghost" onClick={() => { setSession(null); setReceipts(new Map()); setChecked(null); }}>New session</button>}
      </div>
      {engine ? <p className="note">The tasks and the data their tools return go to {modelDestination(engine)}.{!canRun && " Add your AI provider key in AI model settings first: without it every agent fails."}</p>
        : <p className="note" role="status">{startupFailed ? "The assistant could not load. Reload this page to try again." : "Connecting to the assistant before the team can start…"}</p>}
      {outdated && <p className="note">This workspace's last session was made with an older plan. Its runs are still in Run and verify.</p>}
      {problem && <p className="warn" role="alert">{problem}</p>}
      <p id="team-status" role="status" className={(!running && a && TONE[a.status]) || ""}>{running ? "The team is working." : a ? STATUS[a.status] : STATUS.NOT_STARTED}</p>
      {verified && <p id="team-answer">{quoteText(s!.source!)}</p>}

      <div className="table-scroll board" tabIndex={0} role="group" aria-label="Team graph. Pick a step to see what it did.">
        <div className="graph">
          <svg viewBox="0 0 1010 440" aria-hidden="true">
            <defs><marker id="team-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L6 4 L1 7" /></marker>
              <marker id="team-arrow-used" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto"><path className="tip" d="M0 0.5 L7 4 L0 7.5 Z" /></marker></defs>
            {lines}
            <text x={ASK + 10} y={62}>Yes</text><text x={ASK + 10} y={322}>No</text>
          </svg>
          {nodes.map((n) => (
            <button key={n.id} type="button" className={n.look} aria-pressed={open === n.id} aria-controls="team-detail" style={{ left: `${n.x / 10.1}%`, top: `${n.y / 4.4}%` }} onClick={() => { setOpen(n.id); setTo(""); }}>
              {n.name}<small>{n.state}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="cell" id="team-detail" aria-live="polite">
        <h3>{nodes.find((n) => n.id === open)!.name}</h3>
        {open === "you" && <p>You set the budget, read the answer, and decide what the checks leave open. No model takes that decision for you.</p>}
        {open === "workspace" && <p>{started ? `Session ${s!.id.slice(0, 8)}, started ${new Date(s!.started_at).toLocaleString()}. ` : ""}The session is saved in this browser after every step. If this page closes, open it again and resume: finished tasks are kept, and an attempt whose end was not seen counts all the calls set aside for it. A workspace backup holds the runs, not the session; the report holds both.</p>}
        {open === "coordinator" && <p>Fixed code, not a model. It sets calls aside for each agent before any of them starts, so together they cannot pass the budget. {a ? `Used or lost: ${a.spent} of ${s!.budget}.` : ""}</p>}
        {open === "review" && <p>The network <code>{QUOTE.reviewer}</code>, another agent with all the shop's tools. It gets the task again, not the answer in dispute. It may use the same model, so its word is no proof: its facts are checked against the shop's record like any other.</p>}
        {task && <p>Network <code>{task.network}</code>. Its task: <q>{task.prompt}</q></p>}
        {open === "evidence" && <p>Fixed code reads each fact from the shop's own data, without a model, and compares. An agent must also have read that data in its run.</p>}
        {(open === "evidence" || open === "report") && a && a.facts.length > 0 && (
          <div className="table-scroll"><table className="scores" id="team-facts">
            <thead><tr><th scope="col">Fact</th><th scope="col">The shop's record</th><th scope="col">What the agents say</th><th scope="col">Result</th></tr></thead>
            <tbody>{a.facts.map((f) => <tr key={f.name}><td><code>{f.name}</code></td><td>{String(f.source)}</td><td>{f.said.map((x) => <div key={x.task}>{x.network}: {String(x.value)}</div>)}{!f.said.length && "nothing yet"}</td><td><span className={`verdict ${{ CONFIRMED: "pass", DISPUTED: "fail", MISSING: "none" }[f.status]}`}>{f.status}</span></td></tr>)}</tbody>
          </table></div>
        )}
        {open === "discrepancies" && (found.length ? <ul>{found.map((d, i) => <li key={i}><strong>{d.network}</strong>: {d.problem}. {d.resolved ? "Resolved: another run of the task was confirmed." : "Still open."}</li>)}</ul> : <p>{checkedFacts.length ? "None: what the agents said is what the shop's record says." : "Nothing to compare yet."}</p>)}
        {open === "report" && <p>One file with the plan, every attempt and all the signed receipts. Whoever gets it can work out the result again below, without trusting this page or its author's conclusions.</p>}
        {history.length > 0 && (
          <div className="table-scroll"><table className="scores">
            <thead><tr><th scope="col">Task</th><th scope="col">Agent</th><th scope="col">Why</th><th scope="col">Calls</th><th scope="col">Run</th><th scope="col"></th></tr></thead>
            <tbody>{history.map((x, i) => {
              const r = x.execution_id ? receipts.get(x.execution_id) : undefined;
              return <tr key={i}><td>{x.task}</td><td>{x.network}</td><td>{WHY[x.why]}</td><td>{x.used ?? "not known"} of {x.granted}</td><td>{busy(x) ? "Working" : x.status === "RUNNING" ? "INTERRUPTED" : x.status}{r && <div className="note">{r.verification.technical_status}{r.errors.length > 0 && `, ${r.errors.join(", ")}`}</div>}</td>
                <td>{r && <button className="ghost" onClick={() => download(`receipt-${r.execution_id}.json`, r)} aria-label={`Download the receipt of ${x.network} for ${x.task}`}>Receipt</button>}</td></tr>;
            })}</tbody>
          </table></div>
        )}
        {task && started && a && !a.done.includes(task.id) && !running && (
          <div className="actions">
            <label htmlFor="team-assign">Give this task to</label>
            <select id="team-assign" value={to || QUOTE.reviewer} onChange={(e) => setTo(e.target.value)}>{networks.map((n) => <option key={n}>{n}</option>)}</select>
            <button className="ghost" disabled={!engine || s!.budget - a.spent < 2} onClick={() => go(false, { task: task.id, network: to || QUOTE.reviewer })}>Reassign and run</button>
            {s!.budget - a.spent < 2 && <span className="note">No calls are left in this session's budget.</span>}
          </div>
        )}
        {open === "report" && started && !running && <div className="actions"><button onClick={() => saveReport().catch((err) => setProblem(err.message))}>Download the report</button>{!verified && <span className="note">It will say that the result is not verified.</span>}</div>}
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
    </Tool>
  );
}
