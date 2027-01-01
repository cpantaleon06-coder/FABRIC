import {useEffect, useRef, useState} from "react";
import {agents} from "./harness.ts";
import {t} from "./lang.ts";
import {agentName, isAgent, local, type Here, type SharedRow} from "./local.ts";
import {openTool} from "./Tool.tsx";
import {download} from "./download.ts";
import {quotations, revised, sourcesOf, withSources} from "./project.ts";
import type {Project} from "./store.ts";
import "./notebook.css";

type Props={
  project:Project; projects:Project[]; title:string; notice:string; error:string; busy:boolean;
  destination:string; included:boolean; active:boolean; names:string[]; log:{i:number,state:string}[];
  save:(p:Project)=>Promise<boolean>; select:(p:Project)=>void; blank:()=>Project;
  run:()=>void; stop:()=>void; advanced:()=>void; edit:(text:string)=>void;
  here?:Here; shared:SharedRow[]; share:(p:Project)=>void; openShared:(id:string)=>void; seat:(i:number,model:string)=>void;
};
const stages:Record<string,string>={Running:t("Working","Trabajando"),Failed:t("Failed","Falló"),Queued:t("Waiting","En espera"),Cancelled:t("Stopped","Detenido"),Blocked:t("Needs another part","Falta un aporte"),"Awaiting approval":t("Needs your approval","Requiere aprobación"),Saved:t("Ready","Listo")};
const JOBS=[t("Reads and proposes","Lee y propone"),t("Looks for errors","Busca errores"),t("Writes the document","Escribe el documento")];
function markdown(text:string){
  const url=URL.createObjectURL(new Blob([text],{type:"text/markdown;charset=utf-8"}));
  Object.assign(document.createElement("a"),{href:url,download:t("document.md","documento.md")}).click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

// The folders of this computer: take a file as a source, or move the work to another project.
type Look={folder:string;up:string|null;folders:string[];files:string[]};
function Folders({here,locked,add}:{here:Here;locked:boolean;add:(name:string,text:string)=>Promise<void>}){
  const [at,setAt]=useState<Look>();
  const [problem,setProblem]=useState("");
  const act=(work:Promise<unknown>)=>work.then(()=>setProblem(""),(e:Error)=>setProblem(e.message));
  const go=(path:string)=>act(local<Look>("look",{path}).then(setAt));
  const join=(name:string)=>at!.folder.replace(/\/$/,"")+"/"+name;
  const move=(path:string)=>act(local("project",{path}).then(()=>location.reload()));
  return <details className="folders" onToggle={e=>{if(e.currentTarget.open && !at) void go(here.folder)}}>
    <summary>{t("From this computer","Desde esta computadora")}</summary>
    {at && <>
      <small>{at.folder}</small>
      <div className="list">
        {at.up && <button onClick={()=>go(at.up!)}>↑ {t("Up","Subir")}</button>}
        {at.folders.map(f=><button key={f} onClick={()=>go(join(f))}>{f}/</button>)}
        {at.files.map(f=><button key={f} disabled={locked} aria-label={t("Add ","Añadir ")+f} onClick={()=>act(local<{name:string;text:string}>("text",{path:join(f)}).then(x=>add(x.name,x.text)))}>＋ {f}</button>)}
      </div>
      {at.folder!==here.folder && <button disabled={locked} onClick={()=>move(at.folder)}>{t("Work in this folder","Trabajar en esta carpeta")}</button>}
    </>}
    {here.recent.length>0 && <><small>{t("Your other projects","Tus otros proyectos")}</small>
      <div className="list">{here.recent.map(f=><button key={f} title={f} onClick={()=>go(f)}>{f.split("/").pop()}/</button>)}</div></>}
    {problem && <p role="alert">{problem}</p>}
  </details>;
}

function Seat({model,here,included,disabled,name,choose}:{model:string;here:Here;included:boolean;disabled:boolean;name:string;choose:(model:string)=>void}){
  return <select aria-label={name} disabled={disabled} value={model} onChange={e=>choose(e.target.value)}>
    {here.agents.map(a=><option key={a.id} value={"agent:"+a.id}>{a.name}</option>)}
    {isAgent(model) && !here.agents.some(a=>"agent:"+a.id===model) && <option value={model}>{model.slice(6)} ({t("not on this computer","no está en esta computadora")})</option>}
    <option value="">{included?t("Included model","Modelo incluido"):t("Model of the settings","Modelo de la configuración")}</option>
    {model && !isAgent(model) && <option value={model}>{model}</option>}
  </select>;
}

export function Notebook({project:p,projects,title,notice,error,busy,destination,included,active,names,log,save,select,blank,run,stop,advanced,edit,here,shared,share,openShared,seat}:Props){
  const [loading,setLoading]=useState(false);
  const [feedback,say]=useState("");
  const [editing,setEditing]=useState("");
  const [me,setMe]=useState(()=>localStorage.getItem("fabric-name")??"");
  const file=useRef<HTMLInputElement>(null);
  const goal=useRef<HTMLTextAreaElement>(null);
  const last=names.length-1, draft=p.answers[last], done=editing===p.id||p.answers.every(a=>a.trim());
  const locked=loading||busy||!title, started=p.answers.some(a=>a.trim());
  const team=agents(p), sources=sourcesOf(p);
  const hosted=team.some(a=>!isAgent(a.model));
  const oversized=hosted && destination==="Cloudflare Workers AI" && new TextEncoder().encode(JSON.stringify([p.goal,p.notes])).length>31000;
  const waiting=last>0 && p.reviewGate && !done && p.answers.slice(0,last).every(a=>a.trim());
  const quotes=done && p.notes?.trim()?quotations(draft,p.notes):[];
  const mine=shared.find(s=>s.id===p.id);
  const who=[...new Set(team.map(a=>isAgent(a.model)?agentName(a.model,here):destination))].join(", ");
  useEffect(()=>{say("")},[p.id]);
  const change=(next:Project,persist=false)=>{
    setEditing("");select(next);
    if(persist)void save(next).then(()=>{if(mine)share(next)});
    requestAnimationFrame(()=>goal.current?.focus());
  };
  const add=async(files:{name:string;text:string}[])=>{await save(withSources(p,sources.own,[...sources.files,...files]))};
  async function append(files:File[]){
    if(locked||started||!files.length)return;
    setLoading(true);say("");
    try{
      if(files.some(f=>!/[.](md|txt|csv)$/i.test(f.name))||files.reduce((n,f)=>n+f.size,0)>8*1024*1024)throw Error();
      await add(await Promise.all(files.map(async f=>({name:f.name,text:await f.text()}))));
    }catch{say(t("Choose TXT, MD or CSV files, up to 8 MB in all.","Elige archivos TXT, MD o CSV de hasta 8 MB en total."))}
    finally{setLoading(false)}
  }
  const ready=here?here.agents.length:0;
  return <div className="notebook">
    <div className="mast"><a href={here?undefined:"./"}>Fabric</a>
      <span>{here?here.folder.split("/").pop():t("Personal space","Espacio personal")}</span>
      <small role="status">{notice==="Saved locally"?(mine?t("Saved for your team","Guardado para tu equipo"):here?t("Saved on this computer","Guardado en esta computadora"):t("Saved in this browser","Guardado en este navegador")):notice==="Saving…"?t("Saving…","Guardando…"):notice}</small></div>
    <div className="pages">
      <nav aria-label={t("Notebooks","Cuadernos")}>
        <button className="primary" disabled={locked} onClick={()=>change(blank())}>＋ {t("New notebook","Nuevo cuaderno")}</button>
        {projects.length>0 && <div className="recent">{projects.map(item=><button key={item.id} disabled={locked} aria-current={item.id===p.id} onClick={()=>change(item)}>{item.goal.trim()||t("Untitled","Sin título")}</button>)}</div>}
        {shared.some(s=>!projects.some(q=>q.id===s.id)) && <><h2>{t("From your team","De tu equipo")}</h2>
          <div className="recent">{shared.filter(s=>!projects.some(q=>q.id===s.id)).map(s=><button key={s.id} disabled={locked} onClick={()=>openShared(s.id)}>{s.goal.trim()||t("Untitled","Sin título")}<small>{s.by}</small></button>)}</div></>}
        <h2>{t("Sources","Fuentes")}</h2>
        {sources.files.map((f,i)=><details key={f.name+i} className="source"><summary>{f.name}</summary><p>{f.text.slice(0,3000)}{f.text.length>3000 && "…"}</p>
          {!started && <button disabled={locked} onClick={()=>void save(withSources(p,sources.own,sources.files.filter((_,j)=>j!==i)))}>{t("Remove","Quitar")}</button>}</details>)}
        {!started && <div onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void append([...e.dataTransfer.files])}}>
          <input hidden ref={file} type="file" multiple accept=".md,.txt,.csv" onChange={e=>{void append(Array.from(e.target.files??[]));e.target.value=""}}/>
          <button className="attach" disabled={locked} onClick={()=>file.current?.click()}>＋ {t("Add files","Añadir archivos")}<small>TXT · MD · CSV</small></button>
        </div>}
        {(!started || sources.own.trim()) && <textarea aria-label={t("Sources","Fuentes")} rows={5} readOnly={locked||started} placeholder={t("Or paste your notes here.","O pega aquí tus notas.")} value={sources.own} onChange={e=>void save(withSources(p,e.target.value,sources.files))}/>}
        {here && !started && <Folders here={here} locked={locked} add={(name,text)=>add([{name,text}])}/>}
      </nav>
      <div className="sheetArea">
        {!started && <button className="mobileSources" onClick={()=>document.querySelector<HTMLTextAreaElement>(".notebook nav textarea")?.focus()}>{t("Add sources","Añadir fuentes")}</button>}
        <h1>{done?t("Your document","Tu documento"):t("What do you need?","¿Qué necesitas?")}</h1>
        <textarea ref={goal} aria-label={t("Task","Tarea")} rows={done?2:4} readOnly={locked||started} placeholder={t("Turn my notes into a plan with owners and dates. Mark what is missing.","Convierte mis notas en un plan con responsables y fechas. Marca lo que falte.")} value={p.goal} onChange={e=>void save({...p,goal:e.target.value})}/>
        {(!done && !started && !p.goal.trim()) && <div className="starters">
          {[t("Extract agreements, owners and open points","Extrae acuerdos, responsables y pendientes"),t("Compare the options and their risks","Compara las opciones y sus riesgos"),t("Summarize the key points and quote the sources","Resume los puntos clave y cita las fuentes")].map(s=><button key={s} disabled={locked} onClick={()=>{void save({...p,goal:s});goal.current?.focus()}}>{s}</button>)}</div>}
        <div className="buttons">
          {busy ? <button onClick={stop}>{t("Stop","Detener")}</button> : done ? null : waiting ?
            <button onClick={advanced}>{t("Review and allow the writing","Revisar y autorizar la redacción")}</button> : active ?
            <button className="primary" disabled={oversized||locked||!p.goal.trim()||p.roles.some(r=>!r.trim())} onClick={run}>{started?t("Continue","Continuar"):t("Create document","Crear documento")}</button> :
            <button onClick={()=>openTool("assistant")}>{t("Connect a model","Conectar modelo")}</button>}
          {done && <>
            <button className="primary" disabled={locked} onClick={()=>change({...withSources(revised(p),sources.own,[...sources.files.filter(f=>f.name!==t("Previous draft","Borrador anterior")),{name:t("Previous draft","Borrador anterior"),text:draft}]),goal:""},true)}>{t("Ask for changes","Pedir cambios")}</button>
            <button disabled={!draft.trim()} onClick={()=>markdown(draft)}>{t("Download","Descargar")}</button>
            <button onClick={()=>navigator.clipboard.writeText(draft).then(()=>say(t("Copied.","Copiado.")),()=>say(t("Select the document and copy it by hand.","Selecciona el documento y cópialo manualmente.")))}>{t("Copy","Copiar")}</button>
          </>}
          {started && !done && !busy && <button disabled={locked} onClick={()=>change(revised(p),true)}>{t("Change the task","Cambiar la tarea")}</button>}
        </div>
        {oversized && !done && <p role="alert">{t("The text is longer than the included model takes. Shorten the sources","El texto supera el límite del modelo incluido. Acorta las fuentes")}{here?t(", or choose an agent of this computer."," o elige un agente de esta computadora."):"."}</p>}
        {!done && active && <small>{t("Your task and sources go to: ","Tu tarea y tus fuentes se envían a: ")}{who}.</small>}
        {error && <div role="alert">{error.split("\n").map((line,i)=><p key={i}>{line}</p>)}</div>}
        {feedback && <p role="status">{feedback}</p>}
        {busy && <p role="status">{t("Preparing the document","Preparando el documento")} · {p.answers.filter(a=>a.trim()).length} {t("of","de")} {names.length}</p>}
        {done && p.notes?.trim() && <details className="quotes" open={quotes.some(q=>!q.ok)}>
          <summary>{quotes.length ? t(`${quotes.filter(q=>q.ok).length} of ${quotes.length} quotations are in your sources`,`${quotes.filter(q=>q.ok).length} de ${quotes.length} citas están en tus fuentes`) : t("This document quotes none of your sources","Este documento no cita tus fuentes")}</summary>
          <ul>{quotes.map(({quote,ok})=><li key={quote} className={ok?"ok":"no"}>{ok?t("Found","Encontrada"):t("Not in your sources","No está en tus fuentes")}: {quote}</li>)}</ul>
          <small>{t("Fabric compares the words, without AI. It does not check the conclusions: read them.","Fabric compara las palabras, sin IA. No comprueba las conclusiones: léelas.")}</small></details>}
        {done && <textarea className="result" aria-label={t("Editable document","Documento editable")} rows={22} readOnly={locked} value={draft} onChange={e=>{setEditing(p.id);edit(e.target.value)}}/>}
      </div>
      <aside>
        <h2>{t("Team","Equipo")}</h2>
        {here && <small>{ready?t("Found on this computer. Nothing to connect.","Encontrados en esta computadora. No hay nada que conectar."):t("No Claude Code, Codex or Ollama on this computer. The included model does the work.","No hay Claude Code, Codex ni Ollama en esta computadora. Trabaja el modelo incluido.")}</small>}
        {names.map((n,i)=>{
          const stage=log.find(l=>l.i===i)?.state, job=names.length===3?JOBS[i]:n;
          return <div key={p.id+i} className="seat">
            <strong>{job}</strong> <small>{p.answers[i].trim()?t("Ready","Listo"):stage?stages[stage]??stage:""}</small>
            {here && !p.answers[i].trim() ? <Seat model={team[i].model} here={here} included={included} disabled={locked} name={job} choose={m=>seat(i,m)}/> :
              <small>{p.sources[i]||t("Included model","Modelo incluido")}</small>}
            {p.answers[i].trim() && i<last && <details><summary>{t("Read","Leer")}</summary><p>{p.answers[i]}</p></details>}</div>
        })}
        {here ? <>
          <h2>{t("Work together","Trabajar juntos")}</h2>
          {mine ? <small>{t("Shared in this folder. Last change: ","Compartido en esta carpeta. Último cambio: ")}{mine.by}, {new Date(mine.at).toLocaleString()}</small> : <>
            <small>{t("Share this notebook in the project's folder. Everybody who has the folder (Drive, Dropbox, git) opens it in their Fabric.","Comparte este cuaderno en la carpeta del proyecto. Quien tenga la carpeta (Drive, Dropbox, git) lo abre en su Fabric.")}</small>
            <label>{t("Your name","Tu nombre")}<input value={me} maxLength={60} onChange={e=>{setMe(e.target.value);localStorage.setItem("fabric-name",e.target.value)}}/></label>
            <button disabled={locked||!me.trim()||!p.goal.trim()} onClick={()=>share(p)}>{t("Share with my team","Compartir con mi equipo")}</button></>}
        </> : <p className="offer">{t("Do you use Claude Code or Codex? Installed on your computer, Fabric works with them and with your team. ","¿Usas Claude Code o Codex? Instalado en tu computadora, Fabric trabaja con ellos y con tu equipo. ")}<a href="./#install">{t("Install Fabric","Instalar Fabric")}</a></p>}
        <h2>{t("More","Más")}</h2>
        <button onClick={()=>openTool("assistant")}>{t("Model settings","Configurar modelo")}</button>
        {title && <button disabled={locked} onClick={()=>download(t("notebook.json","cuaderno.json"),p)}>{t("Export notebook","Exportar cuaderno")}</button>}
        {title && <button disabled={locked} onClick={()=>{
          if(p.notes?.trim())window.dispatchEvent(new CustomEvent("fabric:review",{detail:{question:p.goal,text:p.notes}}));
          openTool("documents");
        }}>{t("Check documents","Verificar documentos")}</button>}
        <button disabled={locked} onClick={advanced}>{t("Advanced view","Vista avanzada")}</button>
      </aside>
    </div>
  </div>
}
