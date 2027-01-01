// The first screen of `fabric open`: one question for the team on this computer. The harness (packages/harness, Python)
// keeps the rules, the memory and the log. This file starts a job, shows who did what, edits the team and checks the log.
import {Companion} from "./Companion.tsx";
import {createPortal} from "react-dom";
import { useEffect, useState } from "react";
import { verifyChain, type ExecEvent } from "@fabric/exec";
import { token } from "./Board.tsx";
import { assess } from "./capabilities.ts";
import { usage } from "./Documents.tsx";
import { download } from "./download.ts";
import { Deep } from "./Tool.tsx";

type Note = { id: number; kind: "person" | "fact" | "work"; text: string };
type Agent = { id: string; name: string; role: string; delegates: boolean; model: string; notes: Note[] };
type Shared = { id: number; author: string; text: string; goal: string | null };
export type Info = { target: string | null; model: string | null; problem: string | null; agents: Agent[]; shared: Shared[]; jobs: { id: string; goal: string; status: keyof typeof STATUS }[] };
type Step = { id: string; parent: string | null; agent: string; task: string; status: keyof typeof STEP; answer: string | null; problem: string | null; remembered: string[]; refused: string[]; calls: number; notes_read: number };
export type Job = { id: string; goal: string; budget: number; status: keyof typeof STATUS; answer: string | null; steps: Step[]; use: { calls: number; prompt_tokens: number | null; completion_tokens: number | null }; events: ExecEvent[]; damage: string[]; waiting: boolean; required: string[]; minimum: number; approve: boolean };
type Form = { goal: string; document: string; required: string; minimum: number; approve: boolean; budget: number };

export const STATUS = { QUEUED: "Waiting its turn", RUNNING: "Working", COMPLETED: "Finished", FAILED: "No answer", CANCELLED: "Stopped", INTERRUPTED: "Fabric closed before the end" };
const STEP = { WORKING: "Working", DONE: "Done", FAILED: "Failed" };
const active = (s?: string) => s === "QUEUED" || s === "RUNNING";

export async function ask<T>(method: string, params = {}): Promise<T> {
  const r = await fetch("/api/team", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ method, params }) });
  const body = await r.json();
  if (!r.ok) throw new Error(body.error);
  return body;
}

const EMPTY: Form = { goal: "", document: "", required: "", minimum: 1, approve: false, budget: 10 };
const WRITTEN = "fabric-question"; // what is written and not sent yet survives a reload of this tab
const written = (): Form => { try { return { ...EMPTY, ...JSON.parse(sessionStorage.getItem(WRITTEN)!) }; } catch { return EMPTY; } };

export function Crew({ onSaved, onMissing,slot,goal,notes,disabled,accept }: { slot:HTMLDivElement|null; goal:string; notes:string; disabled:boolean; accept:(goal:string,notes:string,answer:string)=>void; onSaved: () => void; onMissing: (why: string) => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [form, setForm] = useState(written);
  const [said, setSaid] = useState("");
  const [openId, setOpenId] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState("");

  const load = () => ask<Info>("info").then(setInfo);
  const act = async (work: () => Promise<unknown>) => {
    try { await work(); setProblem(""); return true; }
    catch (e) { setProblem((e as Error).message); return false; }
    finally { await load().catch(() => {}); }
  };
  useEffect(() => { ask<Info>("info").then((i) => { setInfo(i); if (active(i.jobs[0]?.status)) setOpenId(i.jobs[0].id); }, (e) => onMissing(e.message)); }, []);
  useEffect(() => { try { sessionStorage.setItem(WRITTEN, JSON.stringify(form)); } catch { /* a long document does not fit: only a reload loses it */ } }, [form]);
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
        else { onSaved(); if (!document.activeElement?.closest("#crew-team")) await load(); } // not over what a person is writing
      } catch (e) { if (on) setProblem((e as Error).message); }
    };
    void read();
    return () => { on = false; };
  }, [openId]);

  if (!info) return <p className="note" role="status">Loading…</p>;

  const { agents } = info;
  const saveTeam = (team: Agent[]) => act(() => ask("save_team", { agents: team.map(({ notes: _, ...a }) => a) }));
  const change = (id: string, part: Partial<Agent>) => agents.map((a) => (a.id === id ? { ...a, ...part } : a));
  const same = agents.some((a, i) => !a.name.trim() || !a.role.trim() || agents.some((b, j) => i !== j && a.name.trim().toLowerCase() === b.name.trim().toLowerCase()));
  const set = (part: Partial<Form>) => setForm((f) => ({ ...f, ...part }));
  const start = () => {
    if (!confirm(`Send your question, ${form.document.trim() ? "your document, " : ""}your agents' instructions and what they remember to ${info.target}? They can use up to ${form.budget} model calls.`)) return;
    void act(async () => { setOpenId(await ask<string>("start", { ...form, document: form.document.trim(), required: form.required.trim(), allow: info.target })); });
  };
  const write = (next: Partial<Form>) => { setOpenId(""); setSaid(""); setForm({ ...EMPTY, ...next }); document.getElementById("crew-goal")?.focus(); };
  const addFile = async (file: File) => {
    if (file.size > 8 * 1024 * 1024) return setProblem("Choose a file under 8 MiB.");
    const text = await file.text();
    setForm((f) => ({ ...f, document: [f.document, text].filter((t) => t.trim()).join("\n\n") }));
  };
  const forget = (a: Agent, n: Note) => <li key={n.id}>{n.text} <button className="link" aria-label={`Forget: ${n.text}`} onClick={() => void act(() => ask("forget", { agent: a.id, note: n.id }))}>Forget</button></li>;
  // A function, not a component: what a person opened stays open while the page reads the job again.
  const branch = (step: Step) => {
    const parts = job!.steps.filter((x) => x.parent === step.id);
    return <li key={step.id}>
      <strong>{step.agent}</strong> <span className={`verdict ${step.status === "DONE" ? "pass" : step.status === "FAILED" ? "fail" : "none"}`}>{!active(job!.status) && step.status === "WORKING" ? "Not finished" : STEP[step.status]}</span>
      {step.parent && <p>{step.task}</p>}
      {step.problem && <p className="warn">{step.problem}</p>}
      {step.answer && step.parent && <details open={job!.waiting || undefined}><summary>Its answer</summary><p className="answer">{step.answer}</p></details>}
      {step.remembered.map((t) => <p key={t} className="note">The team will remember: {t}</p>)}
      <p className="note">{step.calls} call{step.calls === 1 ? "" : "s"}{step.notes_read > 0 && `, read ${step.notes_read} notes`}{step.refused.length > 0 && `. Not allowed: ${step.refused.join(" ")}`}</p>
      {parts.length > 0 && <ul>{parts.map(branch)}</ul>}
    </li>;
  };

  const report = job?.answer && (job.required.length > 0 || job.minimum > 1) ? assess(job.answer, { minimum: job.minimum }, job.required.join("\n")) : null;
  return <>
    {slot && createPortal(<Companion info={info} job={job} goal={goal} notes={notes} problem={problem}
      disabled={disabled||same} start={async()=>{
        setJob(null);
        await act(async()=>setOpenId(await ask<string>("start",{goal,document:notes,budget:5,allow:info.target})));
      }}
      stop={()=>void act(()=>ask("cancel",{id:job!.id}))}
      accept={()=>void act(async()=>{
        const full=await ask<Job & {document:string}>("job",{id:job!.id,document:true});
        if(!full.answer||full.status!=="COMPLETED"||(await verifyChain(full.events,full.id)).length)throw Error("Comprueba el registro de la tarea.");
        accept(full.goal,full.document,full.answer);
      })}/>,slot)}
    <div className="focused"><section id="crew" className="drafts desk" aria-labelledby="crew-heading"><div className="paper">
    <h1 id="crew-heading">Give your team a task</h1>
    <p>{agents.length === 1 ? "One AI agent works" : `${agents.length} AI agents share the work`} and you get one answer. They remember what they learn for the next time.</p>
    <div className="brief">
      <label>What do you need?<textarea id="crew-goal" rows={2} maxLength={8000} value={form.goal} onChange={(e) => set({ goal: e.target.value })} placeholder="For example: a one-page plan for a student visit in May" /></label>
      <label>Your notes or a document (optional)<textarea className="sheet" value={form.document} onChange={(e) => set({ document: e.target.value })} placeholder="Paste here what the team must know" /></label>
      <label className="file-action">Add a text file<input type="file" accept=".txt,.md,.csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addFile(f).catch(() => setProblem("This file could not be read.")); }} /></label>
      <details><summary>More options</summary>
        <label>Use at most <select value={form.budget} onChange={(e) => set({ budget: Number(e.target.value) })}>{[5, 10, 20, 30].map((n) => <option key={n} value={n}>{n} model calls</option>)}</select></label>
        <label>Exact words that the answer must have, one per line<textarea rows={2} maxLength={2000} value={form.required} onChange={(e) => set({ required: e.target.value })} /></label>
        <label>Least number of words <input type="number" min={1} max={10000} value={form.minimum} onChange={(e) => set({ minimum: Math.min(10000, Math.max(1, Math.floor(Number(e.target.value)))) })} /></label>
        <label className="tick"><input type="checkbox" checked={form.approve} onChange={(e) => set({ approve: e.target.checked })} />Show me the parts before the final answer</label>
      </details>
    </div>
    <div className="actions"><button disabled={!form.goal.trim() || same || !info.target || active(job?.status)} onClick={start}>Get an answer</button></div>
    <p className="note">{info.target ? `Your text and what the team remembers go to ${info.target}. The rest stays on this computer.` : info.problem}</p>
    {problem && <p className="warn" role="alert">{problem}</p>}

    {job && <article id="crew-run" className="review" aria-labelledby="crew-run-heading">
      <h2 id="crew-run-heading">{job.answer ? "Your answer" : STATUS[job.status]}</h2>
      <p className="note">{job.goal}</p>
      <p role="status" className="note">{job.waiting ? "The parts are ready. Read them below, then let the team write the answer." : active(job.status) ? `Working… ${job.steps.filter((x) => x.status === "DONE").length} of ${job.steps.length || 1} steps finished.` : said}</p>
      {job.waiting && <div className="actions"><button onClick={() => void act(() => ask("approve", { id: job.id }))}>Write the answer</button></div>}
      {job.damage.length > 0 && <p className="warn" role="alert">This record was changed after it was written: {job.damage[0]}.</p>}
      {job.answer && <><p>Nobody has checked this answer. Read it before you use it.</p><p className="answer" id="crew-answer">{job.answer}</p></>}
      {report && <p className={report.passed ? "note" : "warn"}>{report.passed ? "It has the words that you asked for." : report.missing.length ? `Missing: ${report.missing.join(", ")}.` : `It has ${report.words} words. You asked for ${job.minimum} or more.`}</p>}
      <div className="actions">
        {active(job.status) ? <button onClick={() => void act(() => ask("cancel", { id: job.id }))}>Stop</button> : <>
          {job.answer && <button onClick={() => navigator.clipboard.writeText(job.answer!).then(() => setSaid("Copied."), () => setSaid("The browser did not allow it: select the text and copy it."))}>Copy</button>}
          <button onClick={() => void act(async () => { const j = await ask<Job & { document: string }>("job", { id: job.id, document: true }); write({ goal: j.goal, document: j.document, required: j.required.join("\n"), minimum: j.minimum, approve: j.approve, budget: j.budget }); })}>Change and ask again</button>
          {job.answer && <button onClick={() => write({ document: job.answer! })}>Work on this answer</button>}
          <button onClick={() => write({})}>Ask something new</button>
        </>}
      </div>
      {job.steps.length > 0 && <details open={job.waiting || undefined}><summary>Who did what</summary><ul id="crew-steps">{branch(job.steps[0])}</ul>
        <p className="note">Used: {job.use.calls} of {job.budget} model calls{job.use.calls > 0 && `, ${usage({ ...job.use, usd: null })}`}.</p></details>}
      {!active(job.status) && <div className="actions">
        <button onClick={() => void act(async () => download("fabric-work.json", await ask("job", { id: job.id, document: true })))}>Download with its record</button>
        <button onClick={() => { if (confirm("Delete this work, its record and what each agent remembers of it? What the team learned stays in its memory.")) void act(async () => { await ask("delete", { id: job.id }); setOpenId(""); onSaved(); }); }}>Delete</button></div>}
    </article>}

    {info.jobs.length > 0 && <label>Earlier work <select id="crew-pick" value={openId} onChange={(e) => { setSaid(""); setOpenId(e.target.value); }}><option value="">Choose one</option>{info.jobs.map((j) => <option key={j.id} value={j.id}>{j.goal.slice(0, 70)} ({STATUS[j.status]})</option>)}</select></label>}

    <details id="crew-more"><summary>Your team and its memory</summary>
    <h2>What the whole team remembers</h2>
    <p className="note">Every agent reads this. It fills by itself and nobody has checked it: forget what is wrong.</p>
    {info.shared.length > 0 ? <ul id="crew-shared">{info.shared.map((n) => <li key={n.id}>{n.text} <span className="note">From {n.author === "You" ? "you" : n.author}{n.goal ? `, in "${n.goal.slice(0, 70)}"` : n.author !== "You" && ", in work that was deleted"}.</span> <button className="link" aria-label={`Forget: ${n.text}`} onClick={() => void act(() => ask("forget", { agent: null, note: n.id }))}>Forget</button></li>)}</ul> : <p className="note">Empty. It fills as the agents work.</p>}
    <AddNote label="Add a note for everyone" add={(text) => act(() => ask("add_note", { agent: null, text }))} />

    <h2>Your agents</h2>
    {same && <p className="warn" role="alert">Every agent needs instructions and a name of its own.</p>}
    <div className="cells" id="crew-team">{agents.map((a, i) => {
      const works = a.notes.filter((n) => n.kind === "work"), facts = a.notes.filter((n) => n.kind !== "work");
      return <fieldset key={a.id} className="cell" aria-label={a.name || "Agent"}>
        <label>Name<input value={a.name} maxLength={40} onChange={(e) => setInfo({ ...info, agents: change(a.id, { name: e.target.value }) })} onBlur={() => !same && void saveTeam(agents)} /></label>
        <label>What it does<textarea rows={4} maxLength={2000} value={a.role} onChange={(e) => setInfo({ ...info, agents: change(a.id, { role: e.target.value }) })} onBlur={() => !same && void saveTeam(agents)} /></label>
        <label className="tick"><input type="checkbox" checked={a.delegates} onChange={(e) => void saveTeam(change(a.id, { delegates: e.target.checked }))} />Can ask others for help</label>
        <label>AI model (optional)<input value={a.model} maxLength={160} placeholder={info.model ?? ""} onChange={(e) => setInfo({ ...info, agents: change(a.id, { model: e.target.value }) })} onBlur={() => !same && void saveTeam(agents)} /></label>
        <h3>Only this agent remembers</h3>
        {facts.length > 0 && <ul>{facts.map((n) => forget(a, n))}</ul>}
        {works.length > 0 && <details><summary>Past work ({works.length})</summary><ul className="answer">{works.map((n) => forget(a, n))}</ul></details>}
        {!a.notes.length && <p className="note">Empty. Its past work will be here.</p>}
        <AddNote label="Add a note" add={(text) => act(() => ask("add_note", { agent: a.id, text }))} />
        {i > 0 && <button className="link" onClick={() => { if (confirm(`Remove ${a.name} and its memory?`)) void saveTeam(agents.filter((x) => x.id !== a.id)); }}>Remove {a.name}</button>}
      </fieldset>;
    })}</div>
    {agents.length < 8 && <button className="ghost" disabled={same} onClick={() => { let n = agents.length + 1; while (agents.some((a) => a.name === `Agent ${n}`)) n++; void saveTeam([...agents, { id: crypto.randomUUID(), name: `Agent ${n}`, role: "Does the task it is given.", delegates: false, model: "", notes: [] }]); }}>Add an agent</button>}
    <Deep>
      <p>Fixed code keeps the rules: the call limit for the whole team, at most 3 levels, 4 parts at a time, and no agent asks one that is waiting for it. A call is always set aside so that each agent can finish.</p>
      <p>The memory is automatic. After each finished step an agent keeps, for itself, what it was asked and what it answered. The lasting facts it chose go to the whole team, with its name and the work they came from. Before a new step it gets its notes, the team's and its past work most like the task. Every agent also gets your document or, if it is long, the parts most like its task. Text that looks like a key or password is left out, but the check is simple: do not write secrets in a goal.</p>
      <p>The model is {info.model ?? "not set"}. To use another one, set FABRIC_MODEL_URL, FABRIC_MODEL and FABRIC_MODEL_KEY in the project's .env file, which must not be in git. The agents use no tools and do not browse the web. The team, its memory and its work are in .fabric/harness of the project, which git ignores.</p>
    </Deep>
    </details>
  </div></section></div></>;
}

function AddNote({ label, add }: { label: string; add: (text: FormDataEntryValue | null) => Promise<boolean> }) {
  return <form onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; void add(new FormData(f).get("note")).then((ok) => { if (ok) f.reset(); }); }}>
    <label>{label}<input name="note" required maxLength={300} /></label> <button className="ghost">Add</button>
  </form>;
}
