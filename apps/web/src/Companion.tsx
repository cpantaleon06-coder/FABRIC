import {useState} from "react";
import type {Info,Job} from "./Crew.tsx";
import {openTool} from "./Tool.tsx";

const labels = {QUEUED:"En espera",RUNNING:"En curso",COMPLETED:"Finalizado",FAILED:"Falló",CANCELLED:"Cancelado",INTERRUPTED:"Interrumpido"};
export function Companion({info,job,goal,notes,problem,disabled,start,stop,accept}:{
  info:Info;job:Job|null;goal:string;notes:string;problem:string;disabled:boolean;
  start:()=>Promise<void>;stop:()=>void;accept:()=>void;
}){
  const [pending,setPending]=useState(false);
  const active=job?.status==="RUNNING"||job?.status==="QUEUED";
  const long=goal.length>8000||notes.length>8000000;
  return <div className="companion">
    <small>{info.agents.map(a=>a.name).join(" · ")}</small>
    {active ? <button onClick={stop}>Detener equipo local</button> :
      <button className="primary" disabled={pending||disabled||!info.target||!goal.trim()||long}
        onClick={async()=>{setPending(true);try{await start()}finally{setPending(false)}}}>Delegar al equipo local</button>}
    {long && <p>Máximo 8 000 caracteres de tarea y 8 millones de fuentes.</p>}
    <small>{info.target ? `Se enviarán la tarea, las fuentes y la memoria del equipo a ${info.target}. Hasta 5 llamadas.`:info.problem}</small>
    {problem && <p role="alert">{problem}</p>}
    {job && <div aria-live="polite">
      <strong>{labels[job.status]} · {job.goal.slice(0,80)}</strong>
      <p>{job.use.calls}/{job.budget} · {job.steps.map(s=>s.agent).join(" → ")}</p>
      {job.waiting && <button onClick={()=>openTool("crew")}>Revisar los aportes antes de continuar</button>}
      {job.damage.length>0 ? <p role="alert">El registro cambió. Revisa el historial.</p> :
        !pending && job.status==="COMPLETED" && job.answer && <><details><summary>Leer respuesta</summary><p>{job.answer}</p></details>
        <button disabled={disabled} onClick={accept}>Abrir en otro cuaderno</button></>}
    </div>}
  </div>;
}
