import {useEffect, useRef, useState} from "react";

import {token} from "./Board.tsx";
import {openTool} from "./Tool.tsx";
import {download} from "./download.ts";
import {revised} from "./project.ts";
import type {Project} from "./store.ts";
import "./notebook.css";

type Props={
  local:boolean; slot:(el:HTMLDivElement|null)=>void;
  project:Project; projects:Project[]; title:string; notice:string; error:string; busy:boolean;
  destination:string; active:boolean; names:string[]; log:{i:number,state:string}[];
  save:(p:Project)=>Promise<boolean>; select:(p:Project)=>void; blank:()=>Project;
  run:()=>void; stop:()=>void; advanced:()=>void; edit:(text:string)=>void;
};
const stages:Record<string,string>={Running:"Trabajando",Failed:"Falló",Queued:"En espera",Cancelled:"Detenido",Blocked:"Falta un aporte","Awaiting approval":"Requiere aprobación",Saved:"Listo"};
function markdown(text:string){
  const url=URL.createObjectURL(new Blob([text],{type:"text/markdown;charset=utf-8"}));
  Object.assign(document.createElement("a"),{href:url,download:"resultado.md"}).click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function LocalSetup(){
  const [command,setCommand]=useState("");
  const [copied,setCopied]=useState("");
  useEffect(()=>{
    const url=new URL("fabric-cli.tgz",document.baseURI);
    if(!/^https:$/.test(url.protocol))return;
    void fetch(url,{method:"HEAD"}).then(r=>{
      if(r.ok && !r.redirected && !/html/i.test(r.headers.get("Content-Type")??""))
        setCommand("npm exec --yes --ignore-scripts --package="+url.href+" -- fabric open");
    }).catch(()=>{});
  },[]);
  return <details><summary>Usar mi computadora</summary>
    <p>Para trabajar con Codex y Claude Code abre Fabric en la carpeta del proyecto. El equipo web funciona sin instalar nada.</p>
    {command && <><p>Desde una terminal en esa carpeta, con Node 22.18+ y Python 3.10+, ejecuta una línea.</p>
      <code>{command}</code>
      <button onClick={()=>navigator.clipboard.writeText(command).then(()=>setCopied("Copiado"),()=>setCopied("Selecciona la línea para copiarla."))}>Copiar comando</button>
      <small role="status">{copied}</small></>}
    <a href="https://github.com/cpantaleon06-coder/FABRIC/tree/44c1f447e1eb1268fb9ef98fdd42b4e243e2fc467e7d0e324be9613e2f0a6ff0#fabric" target="_blank" rel="noreferrer">Guía de instalación</a></details>;
}
export function Notebook({local,slot,project:p,projects,title,notice,error,busy,destination,active,names,log,save,select,blank,run,stop,advanced,edit}:Props){
  const [loading,setLoading]=useState(false);
  const [feedback,say]=useState("");
  const [editing,setEditing]=useState("");
  const file=useRef<HTMLInputElement>(null);
  const goal=useRef<HTMLTextAreaElement>(null);
  const last=names.length-1, draft=p.answers[last], done=editing===p.id||p.answers.every(a=>a.trim());
  const locked=loading||busy||!title, started=p.answers.some(a=>a.trim());
  const oversized=destination==="Cloudflare Workers AI" && new TextEncoder().encode(JSON.stringify([p.goal,p.notes])).length>31000;
  const waiting=last>0 && p.reviewGate && !done && p.answers.slice(0,last).every(a=>a.trim());
  const change=(next:Project,persist=false)=>{
    setEditing("");say("");select(next);if(persist)void save(next);
    requestAnimationFrame(()=>goal.current?.focus());
  };
  async function append(files:File[]){
    if(locked||started||!files.length)return;
    setLoading(true);say("");
    try{
      if(files.some(f=>!/[.](md|txt|csv)$/i.test(f.name))||files.reduce((n,f)=>n+f.size,0)>8*1024*1024)throw Error();
      const texts=await Promise.all(files.map(async f=>"## "+f.name+"\n"+await f.text()));
      await save({...p,notes:[p.notes,...texts].filter(Boolean).join("\n\n")});
    }catch{say("Elige archivos TXT, MD o CSV de hasta 8 MB en total.")}
    finally{setLoading(false)}
  }
  return <div className="notebook">
    <div className="mast"><strong>Fabric</strong><button onClick={()=>openTool("workspace")}>{title==="Personal Workspace"?"Mi espacio":title||"Mis proyectos"}</button>
      <small role="status">{notice==="Saved locally"?"Guardado en este navegador":notice==="Saving…"?"Guardando…":notice}</small>
      <button disabled={locked} onClick={advanced}>Vista avanzada</button></div>
    <div className="pages">
      <nav aria-label="Cuadernos">
        <button className="primary" disabled={locked} onClick={()=>change(blank())}>＋ Nuevo cuaderno</button>
        <h2>Recientes</h2>
        {!projects.length && <small>Tus cuadernos aparecerán aquí.</small>}
        <div className="recent">{projects.map(item=><button key={item.id} disabled={locked} aria-current={item.id===p.id} onClick={()=>change(item)}>{item.goal.trim()||"Sin título"}</button>)}</div>
        <h2>Fuentes</h2>
        <div onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void append([...e.dataTransfer.files])}}>
          <input hidden ref={file} type="file" multiple accept=".md,.txt,.csv" onChange={e=>{void append(Array.from(e.target.files??[]));e.target.value=""}}/>
          <button className="attach" disabled={locked||started} onClick={()=>file.current?.click()}>＋ Añadir archivos<small>TXT · MD · CSV</small></button>
          <textarea aria-label="Fuentes" rows={8} readOnly={locked||started} placeholder="O pega aquí tus notas, datos o documentos." value={p.notes??""} onChange={e=>void save({...p,notes:e.target.value})}/>
        </div>
        {started && <button disabled={locked} onClick={()=>change(revised(p),true)}>Editar en una copia</button>}
      </nav>
      <div className="sheetArea">
        {!started && <button className="mobileSources" onClick={()=>document.querySelector<HTMLTextAreaElement>(".notebook nav textarea")?.focus()}>Añadir fuentes</button>}
        <h1>{done?"Tu documento":"¿Qué necesitas preparar?"}</h1>
        {!started && <p>Escribe una tarea. El equipo analiza tus fuentes, señala dudas y redacta un documento que puedes editar.</p>}
        <textarea ref={goal} aria-label="Tarea" rows={done?2:4} readOnly={locked||started} placeholder="Convierte mis notas en un plan con responsables y fechas. Marca lo que falte." value={p.goal} onChange={e=>void save({...p,goal:e.target.value})}/>
        {local && <div ref={slot}/> }
        <div className="buttons">
          {busy ? <button onClick={stop}>Detener</button> : done||local ? null : waiting ?
            <button onClick={advanced}>Revisar y autorizar la redacción</button> : active ?
            <button className="primary" disabled={oversized||locked||!p.goal.trim()||p.roles.some(r=>!r.trim())} onClick={run}>{started?"Continuar tarea":"Crear documento →"}</button> :
            <button onClick={()=>openTool("assistant")}>Conectar modelo</button>}
          {done && <>
            <button className="primary" disabled={!draft.trim()} onClick={()=>markdown(draft)}>Descargar documento</button>
            <button onClick={()=>navigator.clipboard.writeText(draft).then(()=>say("Documento copiado."),()=>say("Selecciona el documento y cópialo manualmente."))}>Copiar</button>
            <button disabled={locked} onClick={()=>change({...revised(p),goal:"",notes:[p.notes,"## Borrador anterior",draft].filter(Boolean).join("\n\n")},true)}>Pedir cambios</button>
          </>}
        </div>
        {!local && oversized && !done && <p role="alert">El texto supera el límite del servicio incluido. Acorta las fuentes o <button onClick={()=>openTool("assistant")}>elige otro proveedor</button></p>}
        {!local && !done && active && <small>Al empezar se envían la tarea y las fuentes al proveedor del modelo. {destination}</small>}
        {error && <div role="alert">{error.split("\n").map((line,i)=><p key={i}>{line}</p>)}</div>}
        {feedback && <p role="status">{feedback}</p>}
        {done && <small>Revisa los hechos y las citas antes de compartir el documento.</small>}
        {done && <textarea className="result" aria-label="Documento editable" rows={16} readOnly={locked} value={draft} onChange={e=>{setEditing(p.id);edit(e.target.value)}}/>}
        {busy && <p role="status">Preparando el documento · {p.answers.filter(a=>a.trim()).length} de {names.length} aportes</p>}
        {(!done && !started) && <div className="starters"><h2>Empezar con tus fuentes</h2>
          {["Extrae acuerdos, responsables y pendientes","Compara las opciones y sus riesgos","Resume los puntos clave y cita las fuentes"].map(s=><button key={s} disabled={locked} onClick={()=>{void save({...p,goal:[p.goal,s].filter(Boolean).join("\n")});goal.current?.focus()}}>{s} ↗</button>)}</div>}
        {title && <div className="buttons"><button disabled={locked} onClick={()=>download("cuaderno.json",p)}>Exportar cuaderno</button>
          <button disabled={locked} onClick={()=>{
            if(p.notes?.trim())window.dispatchEvent(new CustomEvent("fabric:review",{detail:{question:p.goal,text:p.notes}}));
            openTool("documents");
          }}>Verificar documentos</button></div>}
      </div>
      <aside>
        {local ? <><h2>Equipo local</h2><p>El coordinador reparte la tarea y reúne los aportes. Puedes revisar la memoria y los resultados de la carpeta.</p></> : <>
        <h2>{p.sources[0]==="Equipo local"?"Resultado local":"Equipo web"}</h2>
        {p.sources[0]!=="Equipo local" && <small>{active?"Modelo configurado":"Falta conectar el modelo"} · {names.length} {names.length===1?"rol":"roles"}</small>}
        {names.map((n,i)=>{
          const stage=log.find(l=>l.i===i)?.state;
          return <details key={p.id+i}><summary>{n==="Planner"?"Análisis":n==="Reviewer"?"Revisión":n==="Editor"?"Redacción":n}
            <small>{p.answers[i].trim()?"Listo":stage?stages[stage]??stage:"Pendiente"}</small></summary>
            <p>{p.answers[i]||p.roles[i]}</p></details>
        })}
        </>}
        {token ? <>
          <button onClick={()=>openTool("crew")}>Equipo y memoria</button>
          <button onClick={()=>openTool("board")}>Tablero de Codex y Claude Code</button></> :
          <LocalSetup/>}
      </aside>
    </div>
  </div>
}
