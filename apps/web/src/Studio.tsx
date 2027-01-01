import {Notebook} from "./Notebook.tsx";
import {ReviewLoop} from "./ReviewLoop.tsx";
import {AgentError,assess,debit,left,solve,checkHostedSize} from "./capabilities.ts";
import {agents, inputs, execute, prompt, LIMIT_MS, type Agent} from "./harness.ts";
import { evaluateText, restoreProject, revised } from "./project.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Board, token } from "./Board.tsx";
import { Crew } from "./Crew.tsx";
import { download } from "./download.ts";
import { openTool, Tool } from "./Tool.tsx";
import { modelDestination, workspace } from "./workspace.ts";
import type { Project } from "./store.ts";
import { agentName, isAgent, local, type Here, type SharedRow } from "./local.ts";
import { t } from "./lang.ts";

const SEATS="fabric-seats"; // which agent of this computer takes each role
let seats:string[]=[];
function takeSeats(here:Here){
  const ids=here.agents.map(a=>"agent:"+a.id), programs=ids.filter(id=>!id.startsWith("agent:ollama/"));
  const [first,second=first]=programs.length?programs:ids.slice(0,1);
  let saved:string[]=[];
  try{saved=JSON.parse(localStorage.getItem(SEATS)??"[]")}catch{/* as if nobody chose */}
  // The reviewer is another agent than the writer, if there are two.
  seats=first?[first,second,first].map((d,i)=>typeof saved[i]==="string" && (!saved[i]||ids.includes(saved[i]))?saved[i]:d):[];
}
// What this computer last saw of each shared notebook. Kept apart from the notebook, so writing in it never brings back an old mark.
const marks={
  key:"",
  read():Record<string,string|null>{try{return JSON.parse(localStorage.getItem(marks.key)??"{}")}catch{return {}}},
  set(id:string,rev:string|null){localStorage.setItem(marks.key,JSON.stringify({...marks.read(),[id]:rev}))},
};


const blank = (): Project => ({
  id: crypto.randomUUID(), goal: "", answers: ["", "", ""], sources: ["", "", ""],
  roles: [
    t("Answer in the language of the task. Study the sources and propose a concrete solution. Separate facts from assumptions.", "Responde en el idioma de la tarea. Analiza las fuentes y propone una solución concreta. Distingue hechos de supuestos."),
    t("Answer in the language of the task. Find contradictions, risks and missing facts in the sources.", "Responde en el idioma de la tarea. Identifica contradicciones, riesgos y datos que faltan en las fuentes."),
    t("Deliver the document that was asked for, in the language of the task. Join the contributions and point out doubts. Support each fact that comes from a source with a short quotation between “ ”, copied word for word, and the name of the source in parentheses. Use short headings and lists, no tables. Do not invent facts or references.",
      "Entrega el documento solicitado en el idioma de la tarea. Integra los aportes y señala dudas. Apoya cada dato que salga de una fuente con una cita breve entre “ ”, copiada palabra por palabra, y el nombre de la fuente entre paréntesis. Usa títulos cortos y listas, sin tablas. No inventes datos ni referencias."),
  ],
  ...(seats.length?{agents:seats.map(model=>({model,document:true,after:[],context:""}))}:{}),
});

export function failureReason(error: unknown) {
  if (error instanceof AgentError) return error.message;
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return "No answer after five minutes. Retry this task.";
    if (error.name === "ProviderError") return "Connection failed. Check the network and provider address, then retry.";
    if (error.name === "ProviderHttpError" && "status" in error) {
      if (error.status === 429) return "Provider limit reached (HTTP 429). Check your quota or retry later.";
      if (typeof error.status === "number") return `Provider returned HTTP ${error.status}. Check model settings or retry.`;
    }
  }
  return "No complete answer received. Retry this task.";
}

export function Studio({ engine, onSaved, children }: { engine: any; onSaved: () => void; children: ReactNode }) {
  // With `fabric open` the question of the advanced view goes to the team in packages/harness. Without Python, to the three agents of this page.
  const [noTeam, setNoTeam] = useState(token ? "" : "hosted");
  const [advanced,setAdvanced]=useState(new URLSearchParams(location.search).has("advanced"));
  const [here,setHere]=useState<Here>(); // the installed Fabric only
  const [shared,setShared]=useState<SharedRow[]>([]);
  const editor = useRef<HTMLTextAreaElement>(null);
  // The simple view is one question and its answer. What a visitor chose is kept for the next visit.
  const [focus,setFocus] = useState(() => localStorage.getItem("fabric-view") !== "all");
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState(blank);
  const [title, setTitle] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const controls=useRef(new Map<number,AbortController>());
  const [log,setLog]=useState<{i:number,state:string,time:string}[]>([]);
  const team=agents(project);
  function configure(i:number,change:Partial<Agent>){
    void save({...project,agents:team.map((a,j)=>i===j?{...a,...change}:a)});
  }
  const controller = useRef<AbortController | null>(null);
  const current = useRef(project);
  const [busy, setBusy] = useState(false);
  const last = project.roles.length - 1;
  const names = project.roles.map((_, i) => i === last ? "Editor" : ["Planner","Reviewer"][i] ?? "Contributor " + (i+1));
  const checks = evaluateText(project);
  const remaining = project.answers.filter(a => !a.trim()).length;
  const ready = engine?.top?.llm && !engine.mockLLM && (engine.publisherFundedLLM || (engine.byokKey && engine.byokKey !== "demo"));
  const model = engine?.modelOverride || engine?.top?.network?.config?.llm_config?.model_name;
  const able = team.every((a,i)=>!!project.answers[i].trim() || isAgent(a.model) || !!ready);
  const complete = project.answers.every(a => a.trim());
  const valid = project.goal.trim() && project.roles.every(r => r.trim());

  function select(next: Project) {
    setLog([]);
    current.current = next;
    setProject(next);
    setNotice("");
    setError("");
  }

  useEffect(() => {
    document.title = "Fabric | Agent workspace";
    (token ? local<Here>("info").then(h=>{setHere(h);marks.key="fabric-shared:"+h.folder;takeSeats(h)}).catch((e:Error)=>setError(e.message)) : Promise.resolve()).then(()=>workspace.info()).then(w => {
      if (!w) throw new Error("Workspace unavailable");
      setTitle(w.name);
      setProjects(w.projects ?? []);
      select(w.projects?.[0] ?? blank());
    }).catch(e => setError(e.message));
    // Another window may have changed this workspace: coming back here shows what it saved, so nothing old is saved over it.
    const refresh = async () => {
      const seen = current.current;
      const list = (await workspace.info())?.projects;
      if (!list || controller.current || current.current !== seen) return;
      setProjects(list);
      const saved = list.find(p => p.id === seen.id);
      if (saved && JSON.stringify(saved) !== JSON.stringify(seen)) select(saved);
    };
    const onFocus = () => void refresh().catch(e => setError(e.message));
    addEventListener("focus", onFocus);
    return () => removeEventListener("focus", onFocus);
  }, []);

  async function save(next: Project, charge?:number) {
    current.current = next;
    setProject(next);
    setProjects(list => [next, ...list.filter(p => p.id !== next.id)]);
    setNotice("Saving…");
    try {
      await workspace.saveProject(next,charge);
      if (next.id in marks.read()) later(next);
      if (current.current === next) setNotice("Saved locally");
      return true;
    } catch {
      setError("Could not save. If this task is open in another window, reload this one. If not, download your work before closing.");
      return false;
    }
  }

  // Shared notebooks are files in the project's folder. Each change goes there, and every 3 seconds the page looks for the team's.
  const unsent=useRef(new Map<string,Project>());
  const sending=useRef<Promise<void>>(Promise.resolve());
  const timer=useRef(0);
  async function replace(next:Project){ // a version of somebody else: the call counts of this browser do not apply to it
    await workspace.deleteProject(next.id);
    await workspace.saveProject(next);
    setProjects(list=>[next,...list.filter(p=>p.id!==next.id)]);
  }
  async function adopt(id:string){
    const found=await local<{notebook:Project;rev:string}>("open",{id});
    const next={...restoreProject(found.notebook),id};
    marks.set(id,found.rev);
    await replace(next);
    select(next);
  }
  async function send(){
    for(const [id,p] of [...unsent.current]){
      unsent.current.delete(id);
      try{
        const r=await local<{rev:string}|{theirs:{notebook:Project;by:string;rev:string}}>("save",{notebook:p,by:localStorage.getItem("fabric-name")??"",rev:marks.read()[id]??null});
        if("rev" in r){marks.set(id,r.rev);continue}
        // Two people changed it at once. Nothing is lost: theirs keeps the place and mine becomes a copy.
        const open=current.current.id===id, mine={...(open?current.current:p),id:crypto.randomUUID(),goal:p.goal+t(" (my copy)"," (mi copia)")};
        unsent.current.delete(id);
        marks.set(id,r.theirs.rev);
        await replace({...restoreProject(r.theirs.notebook),id});
        await workspace.saveProject(mine);
        setProjects(list=>[mine,...list]);
        if(open) select(mine);
        setError(t(`${r.theirs.by} changed this notebook at the same time. Your version is in a copy.`,`${r.theirs.by} cambió este cuaderno al mismo tiempo. Tu versión quedó en una copia.`));
      }catch(e){ if(!unsent.current.has(id)) unsent.current.set(id,p); setError((e as Error).message) }
    }
  }
  function later(p:Project){
    unsent.current.set(p.id,p);
    clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>{sending.current=sending.current.then(send)},600);
  }
  function share(p:Project){marks.set(p.id,marks.read()[p.id]??null);later(p)}
  useEffect(()=>{
    if(!here) return;
    let on=true, next=0;
    const look=async()=>{
      try{
        const rows=await local<SharedRow[]>("shared");
        if(!on) return;
        setShared(rows);
        const row=rows.find(r=>r.id===current.current.id);
        if(row && marks.read()[row.id] && row.rev!==marks.read()[row.id] && !unsent.current.size && !controller.current) await sending.current.then(()=>row.rev!==marks.read()[row.id] && !unsent.current.size ? adopt(row.id) : undefined);
      }catch{/* the next look tries again */}
      if(on) next=window.setTimeout(look,3000);
    };
    void look();
    return ()=>{on=false;clearTimeout(next)};
  },[here]);

  function edit(i: number, text: string, source = "Manual") {
    const p = current.current;
    const answers = [...p.answers];
    const sources = [...p.sources];
    answers[i] = text;
    sources[i] = text.trim() ? source : "";
    return save({ ...p, answers, sources });
  }

  async function reserve(j:number,input:string,tools:unknown[]){
    if(engine?.publisherFundedLLM && !isAgent(team[j].model)) checkHostedSize(team[j].model.trim()||model,input,tools);
    const p=current.current;
    const updated=debit(agents(p),j);
    if(!await save({...p,agents:updated},j)) throw new AgentError("Could not reserve a call. Reload before retrying.");
  }

  async function chat(j:number,input:string,tools:unknown[],signal:AbortSignal){
    const chosen=team[j].model.trim()||model;
    if(isAgent(chosen)){
      const name=agentName(chosen,here);
      const {text}=await local<{text:string}>("ask",{agent:chosen.slice(6),prompt:input},signal)
        .catch((e:Error)=>{throw signal.aborted ? e : new AgentError(`${name}: ${e.message}`)});
      return {content:text,finishReason:"stop",model:name,toolCalls:undefined};
    }
    const result=await engine.top.llm.chat({model:chosen,origin:location.origin,
      ...(tools.length?{tools}:{}),messages:[{role:"user",content:input}],signal})
      // The free service says in plain words why it refused; the runtime passes that on as a plain Error.
      .catch((e:Error)=>{throw engine.publisherFundedLLM && e.name==="Error" ? new AgentError(e.message) : e});
    return {...result,model:result.model||chosen};
  }

  async function run(target?:number) {
    if(controller.current || !(target===undefined?able:isAgent(team[target].model)||ready) || !valid) return;
    const control=new AbortController();
    controller.current=control;
    setBusy(true);
    setError("");
    setLog([]);
    try {
      await execute({project,target,signal:control.signal,controls:controls.current,
        invoke:(i,text,signal)=>solve({project,team,index:i,text,signal,
          reserve,
          chat:(j,input,tools)=>chat(j,input,tools,signal),
          note:state=>{
            const time=new Date().toLocaleTimeString();
            setLog(old=>[{i,state,time},...old].slice(0,200));
          }
        }),
        commit:async(i,text,actual)=>{
          if(!await edit(i,text,actual)) throw Error("Storage");
        },
        event:(i,state,error)=>{
          const time=new Date().toLocaleTimeString();
          setLog(old=>[{i,state,time},...old].slice(0,200));
          if(state==="Failed") setError(old=>[old,names[i]+". "+(error instanceof Error && error.message==="Storage"?"Download your work. Local save failed.":failureReason(error))].filter(Boolean).join(" "));
        }
      });
    } finally {
      controller.current=null;
      controls.current.clear();
      setBusy(false);
    }
  }

  async function readFile(file: File, task: boolean) {
    setBusy(true);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("Choose a file under 8 MiB.");
      const text = await file.text();
      const next = task ? restoreProject(JSON.parse(text)) : {...current.current, notes:[current.current.notes,text].filter(Boolean).join("\n\n")};
      select(next);
      await save(next);
    } catch { setError("Could not load this file. Use a Fabric task or a text source under 8 MiB."); }
    finally { setBusy(false); }
  }

  function resize(add: boolean) {
    const roles = [...project.roles];
    if (add) roles.splice(last,0,"Review the source and identify missing evidence.");
    else if (last) roles.splice(last-1,1);
    if (add && last === 0) roles[1] = blank().roles[2];
    if (roles.length === 1) roles[0] = "Complete the task using the supplied material. Identify unresolved questions.";
    const next=[...team];
    if(add) next.splice(last,0,{model:"",document:true,context:"",after:[]});
    else next.splice(last-1,1);
    next[next.length-1]={...next[next.length-1],after:[]};
    void save({...project, agents:next, roles, answers:roles.map(()=>""), sources:roles.map(()=>"")});
  }

  async function remove() {
    if (!confirm("Delete this task and its contributions?")) return;
    await workspace.deleteProject(project.id);
    const left = projects.filter(p => p.id !== project.id);
    setProjects(left);
    select(left[0] ?? blank());
  }

  const hasWork = project.answers.some(a => a.trim());
  const doc = project.notes ?? "";
  function wrap(before:string, after="") {
    const el=editor.current!;
    const a=el.selectionStart, b=el.selectionEnd;
    void save({...project,notes:doc.slice(0,a)+before+doc.slice(a,b)+after+doc.slice(b)});
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(a+before.length,b+before.length)});
  }
  const Title = noTeam ? "h1" : "h3";
  const drafts = <div className={focus?"focused":"full"}>
    <section className="drafts desk" aria-label="Project workspace">
      <nav aria-label="Projects">
        <h2>Projects</h2>
        <button disabled={!title || busy} onClick={() => select(blank())}>+ New task</button>
        <label className="file-action">Import task<input type="file" aria-label="Import task" accept=".json" disabled={!title || busy}
          onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f) void readFile(f,true)}} /></label>
        {projects.map(p => <button key={p.id} className="ghost" disabled={busy} aria-current={p.id === project.id}
          onClick={() => select(p)}>{p.goal.trim() || "Untitled task"}</button>)}
      <div className="actions">
        <button className="ghost" disabled={busy} onClick={() => download("fabric-task.json", {...project, phraseChecks: checks})}>Download task</button>
        <button className="ghost" disabled={busy || !projects.some(p => p.id === project.id)} onClick={() => remove().catch(e => setError(e.message))}>Delete task</button>
      </div>
      </nav>
      <div className="paper">
      <div className="strip"><Title>{noTeam ? "Give your team a task" : "Your draft"}</Title><span role="status">{notice}</span>
      <button aria-expanded={!focus} onClick={()=>{localStorage.setItem("fabric-view",focus?"all":"simple");setFocus(!focus)}}>{focus?"Show all options":"Show fewer options"}</button></div>
      <p>{names.length===1?"One AI agent works":`${names.length} AI agents work`} on it and you get one answer.</p>
      <div className="brief">
      <label>What do you need?
        <textarea rows={2} disabled={!title || busy || hasWork} value={project.goal}
          placeholder="For example: a one-page plan for a student visit in May"
          onChange={e => save({ ...project, goal: e.target.value })} />
      </label>
      <div className="strip expert" aria-label="Markdown tools">
        <fieldset disabled={busy || !title || hasWork}>
          <button onClick={()=>wrap("## ")}>Heading</button>
          <button onClick={()=>wrap("**","**")}>Bold</button>
          <button onClick={()=>wrap("*","*")}>Italic</button>
          <button onClick={()=>wrap("- ")}>List</button>
        </fieldset>
        <a download="document.md" href={"data:text/markdown;charset=utf-8,"+encodeURIComponent(doc)}>Export .md</a>
      </div>
      <label>Your notes or a document (optional)
      <textarea ref={editor} className="sheet" readOnly={!title || busy || hasWork} value={doc}
        placeholder="Paste here what the team must know"
        onChange={e=>save({...project,notes:e.target.value})}/></label>
      <div className="strip"><small className="expert">{doc.match(/\S+/g)?.length ?? 0} words</small>
      {hasWork && <small className="expert">Source locked · revise to edit</small>}
      <label className="file-action">Add a text file<input type="file" accept=".txt,.md,.csv" disabled={!title || busy || hasWork}
        onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f) void readFile(f,false)}} /></label>
      </div>
      <details className="expert"><summary>Review criteria</summary>
      <label>Required phrases · one per line
        <textarea rows={2} disabled={!title || busy || hasWork} value={project.required ?? ""} placeholder="Optional, case-sensitive"
          onChange={e=>save({...project,required:e.target.value})}/>
      </label></details>
      </div>
      <div className="actions">
        {busy ? <button onClick={() => controller.current?.abort()}>Stop</button> :
          <button className={complete?"expert":""} disabled={!valid || !ready || complete || (!!project.reviewGate && last>0 && remaining===1 && !project.answers[last].trim())} onClick={()=>void run()}>{complete ? "Draft ready" : hasWork ? "Continue" : "Get an answer"}</button>}
        {(hasWork || team.some(a=>a.spent)) && <button className="ghost" disabled={busy} onClick={()=>{const next=revised(project);select(next);void save(next)}}>Change and ask again</button>}
        {hasWork && <button className="ghost simple" disabled={busy} onClick={()=>select(blank())}>Ask something new</button>}

      </div>
      {busy && <p role="status">Working… {project.answers.length-remaining} of {names.length} agents finished.</p>}
      {!complete && <p className="note simple">{ready ? `Your text goes to ${modelDestination(engine)}. This can use up to ${team.reduce((sum,a)=>sum+left(a),0)} model calls.` :
        <>This needs a key from an AI provider. <button className="link" onClick={()=>openTool("assistant")}>Add a key</button></>}</p>}
      <p className="note expert">{ready ? `Up to ${team.reduce((sum,a)=>sum+left(a),0)} calls left across this task to ${modelDestination(engine)} using ${model} unless overridden. Each role receives the task and criteria. The editor receives all contributions.` :
        "Choose a model, or copy each prompt into another tool and paste its answer below."}</p>
      {project.reviewGate && last>0 && !complete && <button disabled={busy || !ready || !valid || project.answers.slice(0,last).some(a=>!a.trim())} onClick={()=>void run(last)}>Approve and run editor</button>}
      {log.length>0 && <details className="expert"><summary>Run history · {log[0].time}</summary>
        {log.map((e,k)=><div key={k}>{e.time} · {names[e.i]} · {e.state}</div>)}</details>}
      {error && <p role="alert" className="warn">{error}</p>}
      {complete && <section className="review" aria-label="Review result">
        <h2>Your answer</h2>
        <p>Nobody has checked these facts. Read it before you use it.</p>
        <p className="expert">{assess(project.answers[last],team[last],project.required).passed?"Editor checks passed":"Editor checks need attention"} · minimum {team[last].minimum??1} words</p>
        {checks.length>0 && <p>{checks.filter(c=>c.found).length} of {checks.length} required phrases found.</p>}
        {checks.map(c=><div key={c.term}>{c.found ? "Found" : "Missing"} · {c.term}</div>)}
        {last>0 && <div className="expert"><ReviewLoop remaining={team.map(left)} key={JSON.stringify([project.id,project.roles,model,team.map(a=>a.model)])} original={project.answers[last]} goal={project.goal}
          roles={project.roles} required={project.required??""} minimum={team[last].minimum??1}
          names={names} busy={busy} ready={!!ready} gate={!!project.reviewGate}
          begin={()=>{
            const c=new AbortController();
            controller.current=c;
            setBusy(true);setError("");
            return c.signal;
          }}
          end={()=>{controller.current=null;setBusy(false)}}
          request={async(i,text,signal)=>{
            await reserve(i,text,[]);
            signal.throwIfAborted();
            const combined=AbortSignal.any([signal,AbortSignal.timeout(LIMIT_MS)]);
            const result=await chat(i,text,[],combined);
            combined.throwIfAborted();
            if(result.finishReason!=="stop"||result.toolCalls?.length||!result.content?.trim())
              throw new AgentError("Incomplete response. Review stopped.");
            return result.content;
          }}
          accept={draft=>{
            const next={...project,id:crypto.randomUUID(),answers:[...project.answers.slice(0,last),draft],
              sources:[...project.sources.slice(0,last),"Review proposal"]};
            select(next);void save(next);
          }}/></div>}
        <textarea aria-label="Edit result" rows={12} disabled={busy} value={project.answers[last]} onChange={e=>edit(last,e.target.value)}/>
        <button className="expert" disabled={busy} onClick={()=>{const next={...revised(project),notes:project.answers[last]};select(next);void save(next);editor.current?.focus()}}>Use as new document</button>
        <button className="ghost" onClick={()=>navigator.clipboard.writeText(project.answers[last]).then(()=>setNotice("Result copied"),()=>setError("Clipboard unavailable."))}>Copy</button>
      </section>}
      </div>
      <aside aria-label="Agents"><div className="actions roster"><h2>Team · {names.length}</h2>
        {!hasWork && !team.some(a=>a.spent) && <><button className="ghost" disabled={busy || !title} onClick={()=>resize(true)}>Add contributor</button>
        <button className="ghost" disabled={busy || !title || !last} onClick={()=>resize(false)}>Remove contributor</button></>}
      </div>
      {last>0 && <label><input type="checkbox" checked={!!project.reviewGate} disabled={busy || complete} onChange={e=>save({...project,reviewGate:e.target.checked})}/> Pause before editor</label>}
      <p className="note">Open a role to change its model or inputs. Clear downstream answers before editing their sources. Attempts count even on failure. Start a revision to reset budgets or resize the team after running.</p>
      <div className="three">
        {names.map((name, i) => {
          const a=team[i];
          const report=assess(project.answers[i],a,project.required);
          const deps=inputs(project,i);
          const blocked=deps.some(j=>!project.answers[j].trim());
          const locked=busy || !title || project.answers.some((v,j)=>j>i && v.trim() && inputs(project,j).includes(i));
          const stage=log.find(e=>e.i===i)?.state;
          return <details key={project.id+name}>
            <summary>{name} · <small>{project.sources[i] || (busy && stage ? stage : blocked ? "Waiting" : stage==="Failed" || stage==="Cancelled" ? stage : "Ready")}</small></summary>
            {busy && controls.current.has(i) && <button onClick={()=>controls.current.get(i)?.abort()}>Cancel {name}</button>}
            <small>Role {i+1} · {a.spent??0} / {a.limit??5} calls used</small>
            <label className="agent-limit">Call limit per task
              <input type="number" min={0} max={50} disabled={busy} value={a.limit??5}
                onChange={e=>configure(i,{limit:Math.min(50,Math.max(0,Math.floor(Number(e.target.value))))})}/>
            </label>
            {project.answers[i].trim() && <p className="note">{report.passed?"Meets criteria":"Needs review"} · {report.words} words · {report.missing.length} missing phrases</p>}
            <details><summary>Memory · {a.memory?.length??0} characters</summary>
              <p className="note">Saved locally for this role and copied into revisions, prompts and exports. Review before reuse.</p>
              <textarea aria-label={name+" memory"} disabled={busy} maxLength={4000} value={a.memory??""} onChange={e=>configure(i,{memory:e.target.value})}/>
              <button disabled={busy || !project.answers[i].trim()} onClick={()=>configure(i,{memory:project.answers[i].slice(0,4000)})}>Replace with answer (first 4,000)</button>
              <button disabled={busy || !a.memory} onClick={()=>configure(i,{memory:""})}>Forget here</button>
            </details>
            <fieldset disabled={locked || !!project.answers[i].trim()} className="policy">
              <details><summary>Tools and evaluation</summary>
                <p className="note">Optional tools require a compatible model. Each follow-up and consultation uses another call.</p>
                <label><input type="checkbox" disabled={!a.document} checked={!!a.search && a.document} onChange={e=>configure(i,{search:e.target.checked})}/> Find exact document lines</label>
                <label><input type="checkbox" checked={!!a.inspect} onChange={e=>configure(i,{inspect:e.target.checked})}/> Check draft before submitting</label>
                {last>0 && <label><input type="checkbox" checked={!!a.consult} onChange={e=>configure(i,{consult:e.target.checked})}/> {i===last?"Consult opted-in roles":"Allow editor to request a critique"}</label>}
                <label>Minimum words
                  <input type="number" min={1} max={10000} value={a.minimum??1} onChange={e=>configure(i,{minimum:Math.max(1,Math.min(10000,Math.floor(Number(e.target.value))))})}/>
                </label>
              </details>
              <label>Model override
                {engine?.publisherFundedLLM ?
                  <select value={a.model} onChange={e=>configure(i,{model:e.target.value})}>
                    <option value="">Default</option>
                    {[...new Set(["@cf/openai/gpt-oss-20b","@cf/openai/gpt-oss-120b",a.model])].filter(Boolean).map(m=><option key={m}>{m}</option>)}
                  </select> :
                  <input placeholder={model || "Provider default"} maxLength={160} value={a.model} onChange={e=>configure(i,{model:e.target.value})}/>}
              </label>
              <label><input type="checkbox" checked={a.document} onChange={e=>configure(i,{document:e.target.checked,search:false})}/> Include document directly</label>
              <label>Role notes<textarea rows={2} value={a.context} onChange={e=>configure(i,{context:e.target.value})}/></label>
              {i!==last && names.slice(0,i).map((n,j)=><label key={n}><input type="checkbox" checked={a.after.includes(j)} onChange={e=>configure(i,{after:e.target.checked?[...a.after,j]:a.after.filter(k=>k!==j)})}/> Receive output from {n}</label>)}
            </fieldset>
            {deps.length>0 && <p className="note">Inputs may quote the document · {deps.map(j=>names[j]).join(", ")}</p>}
            {!project.answers[i].trim() && !(i===last && last>0 && project.reviewGate) && <button disabled={locked || blocked || !valid || !ready || !left(a)} onClick={()=>void run(i)}>Run {name}</button>}
            <textarea aria-label={name + " instructions"} rows={3} disabled={locked || !!project.answers[i].trim()}
              value={project.roles[i]} onChange={e => save({ ...project, roles: project.roles.map((r, j) => i === j ? e.target.value : r) })} />
            <textarea aria-label={name + " answer"} rows={9} readOnly={locked || blocked || !valid}
              placeholder={i === last ? "Final draft for your review" : "Paste a contribution or run the team"}
              value={project.answers[i]} onChange={e => edit(i, e.target.value)} />
            <div className="actions">
              <button className="link" disabled={!valid || blocked} onClick={() =>
                navigator.clipboard.writeText(prompt(project, i)).then(() => setNotice(name + " prompt copied"), () => setError("Clipboard unavailable."))}>Copy prompt</button>
              {project.answers[i] && <button className="link" disabled={locked} onClick={() => {
                if (confirm("Clear this answer so it can be replaced?")) edit(i, "");
              }}>Clear answer</button>}
            </div>
          </details>;
        })}
      </div>
      </aside>
    </section>
  </div>;
  return <div id="studio">
    {!advanced ? <Notebook project={project} projects={projects} title={title} notice={notice} error={error}
      busy={busy} destination={engine?.publisherFundedLLM?"Cloudflare Workers AI":modelDestination(engine)}
      included={!!ready} active={able} names={names} log={log} save={save} select={select} blank={blank}
      run={()=>void run()} stop={()=>controller.current?.abort()} advanced={()=>setAdvanced(true)}
      edit={text=>void edit(last,text)} here={here} shared={shared} share={share} openShared={id=>void adopt(id).catch(e=>setError(e.message))}
      seat={(i,model)=>{seats[i]=model;localStorage.setItem(SEATS,JSON.stringify(seats));configure(i,{model})}}/> : <>
    <header><strong>Fabric</strong><button disabled={busy} onClick={()=>setAdvanced(false)}>{t("Back to the notebook","Volver al cuaderno")}</button><button className="link" onClick={() => openTool("workspace")}>{title}</button>
      <button className="link" onClick={() => openTool("assistant")}>Model settings</button></header>
    {token && noTeam && <p className="warn" role="alert">{noTeam}</p>}
    {noTeam ? drafts : <Crew onSaved={onSaved} onMissing={setNoTeam} />}</>}
    <details id="tools" open={advanced}><summary>{t("Advanced tools","Herramientas avanzadas")}</summary>
    <Board />
    <div className="band tools">
      {advanced && !noTeam && <Tool id="drafts" title="Drafts, step by step" about="Run each agent yourself, or paste answers from another AI tool.">{drafts}</Tool>}
      {children}
    </div></details>
  </div>;
}
