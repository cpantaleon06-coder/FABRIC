// Agents that share work, on this computer. The harness (packages/harness, Python) keeps the rules, the memory and
// the log; `fabric open` serves it. This file edits the team, starts a job, shows who did what and checks the log.
import { useEffect, useState } from "react";
import { verifyChain, type ExecEvent } from "@fabric/exec";
import { token } from "./Board.tsx";
import { usage } from "./Documents.tsx";
import { Deep, Tool } from "./Tool.tsx";

type Note = { id: number; kind: "person" | "fact" | "work"; text: string };
type Agent = { id: string; name: string; role: string; delegates: boolean; notes: Note[] };
export type Info = { target: string | null; model: string | null; problem: string | null; agents: Agent[]; jobs: { id: string; goal: string; status: keyof typeof STATUS }[] };
type Step = { id: string; parent: string | null; agent: string; task: string; status: keyof typeof STEP; answer: string | null; problem: string | null; remembered: string[]; refused: string[]; calls: number; notes_read: number };
export type Job = { id: string; goal: string; budget: number; status: keyof typeof STATUS; answer: string | null; steps: Step[]; use: { calls: number; prompt_tokens: number | null; completion_tokens: number | null }; events: ExecEvent[]; damage: string[] };

const STATUS = { QUEUED: "Waiting its turn", RUNNING: "Working", COMPLETED: "Finished", FAILED: "No answer", CANCELLED: "Stopped", INTERRUPTED: "Fabric closed before the end" };
const STEP = { WORKING: "Working", DONE: "Done", FAILED: "Failed" };
const active = (s?: string) => s === "QUEUED" || s === "RUNNING";

export async function ask<T>(method: string, params = {}): Promise<T> {
  const r = await fetch("/api/team", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ method, params }) });
  const body = await r.json();
  if (!r.ok) throw new Error(body.error);
  return body;
}

export function Crew() {
  const [info, setInfo] = useState<Info | null>(null);
  const [goal, setGoal] = useState("");
  const [budget, setBudget] = useState(10);
  const [openId, setOpenId] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState("");

  const load = () => ask<Info>("info").then(setInfo);
  const act = async (work: () => Promise<unknown>) => {
    try { await work(); setProblem(""); return true; }
    catch (e) { setProblem((e as Error).message); return false; }
    finally { await load().catch(() => {}); }
  };
  useEffect(() => { if (token) load().catch((e) => setProblem(e.message)); }, []);
  useEffect(() => {
    setJob(null);
    if (!openId) return;
    let on = true;
    const read = async () => {
      try {
        const j = await ask<Job>("job", { id: openId });
        const damage = await verifyChain(j.events, j.id); // this page's own check of what Python wrote
        if (!on) return;
        setJob({ ...j, damage });
        if (active(j.status)) setTimeout(() => on && void read(), 1000);
        else if (!document.activeElement?.closest("#crew-team")) await load(); // not over what a person is writing
      } catch (e) { if (on) setProblem((e as Error).message); }
    };
    void read();
    return () => { on = false; };
  }, [openId]);

  if (!token) return null;
  const frame = (children: React.ReactNode) => <Tool id="crew" title="Agents that share work" about="Give one goal. The agents split it, help each other and remember.">{children}</Tool>;
  if (!info) return frame(<p role={problem ? "alert" : undefined} className={problem && "warn"}>{problem || "Loading…"}</p>);

  const { agents } = info;
  const saveTeam = (team: Agent[]) => act(() => ask("save_team", { agents: team.map(({ notes: _, ...a }) => a) }));
  const change = (id: string, part: Partial<Agent>) => agents.map((a) => (a.id === id ? { ...a, ...part } : a));
  const same = agents.some((a, i) => !a.name.trim() || !a.role.trim() || agents.some((b, j) => i !== j && a.name.trim().toLowerCase() === b.name.trim().toLowerCase()));
  const start = () => {
    if (!confirm(`Send this goal, your agents' instructions and their memory to ${info.target}? They can use up to ${budget} model calls.`)) return;
    void act(async () => { setOpenId(await ask<string>("start", { goal, budget, allow: info.target })); });
  };
  const forget = (a: Agent, n: Note) => <li key={n.id}>{n.text} <button className="link" aria-label={`Forget: ${n.text}`} onClick={() => void act(() => ask("forget", { agent: a.id, note: n.id }))}>Forget</button></li>;
  const Branch = ({ step }: { step: Step }) => {
    const parts = job!.steps.filter((x) => x.parent === step.id);
    return <li>
      <strong>{step.agent}</strong> <span className={`verdict ${step.status === "DONE" ? "pass" : step.status === "FAILED" ? "fail" : "none"}`}>{!active(job!.status) && step.status === "WORKING" ? "Not finished" : STEP[step.status]}</span>
      {step.parent && <p>{step.task}</p>}
      {step.problem && <p className="warn">{step.problem}</p>}
      {step.answer && step.parent && <details><summary>Its answer</summary><p className="answer">{step.answer}</p></details>}
      {step.remembered.map((t) => <p key={t} className="note">Will remember: {t}</p>)}
      <p className="note">{step.calls} call{step.calls === 1 ? "" : "s"}{step.notes_read > 0 && `, read ${step.notes_read} of its notes`}{step.refused.length > 0 && `. Not allowed: ${step.refused.join(" ")}`}</p>
      {parts.length > 0 && <ul>{parts.map((x) => <Branch key={x.id} step={x} />)}</ul>}
    </li>;
  };

  return frame(<>
    <p>The first agent leads. It decides, while it works, who does each part. Each agent remembers its own work for next time, and Fabric never shows its memory to the others.</p>
    <div className="ask">
      <label htmlFor="crew-goal">Your goal</label>
      <textarea id="crew-goal" rows={3} maxLength={8000} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Say what you need, for whom, and what they must know." />
    </div>
    <div className="actions">
      <label htmlFor="crew-budget">Use at most</label>
      <select id="crew-budget" value={budget} onChange={(e) => setBudget(Number(e.target.value))}>{[5, 10, 20, 30].map((n) => <option key={n} value={n}>{n} model calls</option>)}</select>
      <button disabled={!goal.trim() || same || !info.target} onClick={start}>Start the team</button>
    </div>
    <p className="note">{info.target ? `The goal, the instructions and what each agent remembers go to ${info.target}. The rest stays on this computer.` : info.problem}</p>
    {problem && <p className="warn" role="alert">{problem}</p>}

    {info.jobs.length > 0 && <div className="actions"><label htmlFor="crew-pick">Work</label>
      <select id="crew-pick" value={openId} onChange={(e) => setOpenId(e.target.value)}><option value="">Choose one</option>{info.jobs.map((j) => <option key={j.id} value={j.id}>{j.goal.slice(0, 70)} ({STATUS[j.status]})</option>)}</select></div>}
    {job && <article className="capsule" id="crew-run" aria-labelledby="crew-run-heading">
      <h3 id="crew-run-heading">{job.goal}</h3>
      <p role="status"><span className={`verdict ${job.status === "COMPLETED" || active(job.status) ? "none" : "cannot"}`}>{STATUS[job.status]}</span></p>
      {job.damage.length > 0 && <p className="warn" role="alert">This record was changed after it was written: {job.damage[0]}.</p>}
      {job.answer && <><p className="answer" id="crew-answer">{job.answer}</p><p className="note">Nobody has checked this answer. Read it before you use it.</p></>}
      {job.steps.length > 0 && <><h4>Who did what</h4><ul id="crew-steps"><Branch step={job.steps[0]} /></ul></>}
      <p className="note">Used: {job.use.calls} of {job.budget} model calls{job.use.calls > 0 && `, ${usage({ ...job.use, usd: null })}`}.</p>
      {active(job.status) ? <button onClick={() => void act(() => ask("cancel", { id: job.id }))}>Stop</button>
        : <button className="ghost" onClick={() => { if (confirm("Delete this work, its record and what the agents remember of it? Facts they learned stay in their memory.")) void act(async () => { await ask("delete", { id: job.id }); setOpenId(""); }); }}>Delete</button>}
    </article>}

    <h3>Your team</h3>
    {same && <p className="warn" role="alert">Every agent needs instructions and a name of its own.</p>}
    <div className="cells" id="crew-team">{agents.map((a, i) => {
      const works = a.notes.filter((n) => n.kind === "work"), facts = a.notes.filter((n) => n.kind !== "work");
      return <fieldset key={a.id} className="cell" aria-label={a.name || "Agent"}>
        <label>Name<input value={a.name} maxLength={40} onChange={(e) => setInfo({ ...info, agents: change(a.id, { name: e.target.value }) })} onBlur={() => !same && void saveTeam(agents)} /></label>
        <label>What it does<textarea rows={4} maxLength={2000} value={a.role} onChange={(e) => setInfo({ ...info, agents: change(a.id, { role: e.target.value }) })} onBlur={() => !same && void saveTeam(agents)} /></label>
        <label className="tick"><input type="checkbox" checked={a.delegates} onChange={(e) => void saveTeam(change(a.id, { delegates: e.target.checked }))} />Can ask others for help</label>
        <h4>Its memory</h4>
        {facts.length > 0 && <ul>{facts.map((n) => forget(a, n))}</ul>}
        {works.length > 0 && <details><summary>Past work ({works.length})</summary><ul className="answer">{works.map((n) => forget(a, n))}</ul></details>}
        {!a.notes.length && <p className="note">Empty. It fills as the agent works.</p>}
        <form onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; void act(() => ask("add_note", { agent: a.id, text: new FormData(f).get("note") })).then((ok) => { if (ok) f.reset(); }); }}>
          <label>Add a note<input name="note" required maxLength={300} /></label> <button className="ghost">Add</button>
        </form>
        {i > 0 && <button className="link" onClick={() => { if (confirm(`Remove ${a.name} and its memory?`)) void saveTeam(agents.filter((x) => x.id !== a.id)); }}>Remove {a.name}</button>}
      </fieldset>;
    })}</div>
    {agents.length < 8 && <button className="ghost" disabled={same} onClick={() => { let n = agents.length + 1; while (agents.some((a) => a.name === `Agent ${n}`)) n++; void saveTeam([...agents, { id: crypto.randomUUID(), name: `Agent ${n}`, role: "Does the task it is given.", delegates: false, notes: [] }]); }}>Add an agent</button>}
    <Deep>
      <p>Fixed code keeps the rules: the call limit for the whole team, at most 3 levels, 4 parts at a time, and no agent asks one that is waiting for it. A call is always set aside so that each agent can finish.</p>
      <p>The memory is automatic: after each finished step an agent keeps what it was asked and what it answered, and the lasting facts it chose. Before a new step it gets its facts and the past work most like the task. Text that looks like a key or password is left out, but the check is simple: do not write secrets in a goal.</p>
      <p>The model is {info.model ?? "not set"}. To use another one, set FABRIC_MODEL_URL, FABRIC_MODEL and FABRIC_MODEL_KEY in the project's .env file, which must not be in git. The agents use no tools and do not browse the web. The team, its memory and its work are in .fabric/harness of the project, which git ignores.</p>
    </Deep>
  </>);
}
