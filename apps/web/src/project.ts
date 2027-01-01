import {validate, inputs} from "./harness.ts";
import type { Project } from "./store.ts";

export function restoreProject(p: Partial<Project>): Project {
  const strings = (a: unknown): a is string[] => Array.isArray(a) && a.every(v => typeof v === "string");
  if (typeof p?.goal !== "string" || !strings(p.roles) || !strings(p.answers) ||
      !p.roles.length || p.roles.length !== p.answers.length ||
      (p.required !== undefined && typeof p.required !== "string") ||
      (p.notes !== undefined && typeof p.notes !== "string") ||
      (p.answers.at(-1)?.trim() && p.answers.slice(0,-1).some(a => !a.trim())))
    throw new Error("Invalid task structure");
  if(p.files!==undefined && !(Array.isArray(p.files) && p.files.every(f=>typeof f?.name==="string" && typeof f.text==="string"))) throw new Error("Invalid sources");
  const agents=validate(p,p.roles.length);
  const restored:Project={ ...(p.files?{files:p.files.map(({name,text})=>({name,text})),own:typeof p.own==="string"?p.own:""}:{}), agents, reviewGate:p.reviewGate, id: crypto.randomUUID(), goal: p.goal, roles: p.roles, answers: p.answers,
    notes: p.notes ?? "", required: p.required ?? "", sources: p.answers.map(a => a ? "Imported" : "") };
  if(restored.answers.some((v,i)=>v.trim() && inputs(restored,i).some(j=>!restored.answers[j].trim()))) throw Error("Missing dependency");
  return restored;
}

export function evaluateText(p: Project) {
  const draft = p.answers.at(-1) ?? "";
  return [...new Set((p.required ?? "").split("\n").map(s => s.trim()).filter(Boolean))]
    .map(term => ({term, found: draft.includes(term)}));
}

export function revised(p: Project): Project {
  return {...p, agents:p.agents?.map(a=>({...a,spent:0})), id: crypto.randomUUID(), answers:p.roles.map(()=>""), sources:p.roles.map(()=>"")};
}

// A notebook's sources: pasted text and a list of files. The agents get them as one text, each file under its name.
const joined=(own:string,files:{name:string;text:string}[])=>[own,...files.map(f=>"## "+f.name+"\n"+f.text)].filter(s=>s.trim()).join("\n\n");
export const sourcesOf=(p:Project)=>p.files && joined(p.own??"",p.files)===(p.notes??"") ? {own:p.own??"",files:p.files} : {own:p.notes??"",files:[]};
export const withSources=(p:Project,own:string,files:{name:string;text:string}[]):Project=>({...p,own,files,notes:joined(own,files)});

// Fixed code, not a model: is each quotation of the document really in the sources, word for word?
const flat=(s:string)=>s.replace(/[*_`\\]/g,"").replace(/[“”«»"]/g,"").replace(/[‘’]/g,"'").replace(/\s+/g," ").trim();
export function quotations(draft:string,notes:string){
  const all=flat(notes), found=new Map<string,boolean>();
  for(const m of draft.matchAll(/“([^“”]{12,600})”|«([^«»]{12,600})»|"([^"\n]{12,600})"/g)){
    const quote=flat(m[1]??m[2]??m[3]).replace(/[.,;:]+$/,"");
    if(quote) found.set(quote,all.includes(quote));
  }
  return [...found].map(([quote,ok])=>({quote,ok}));
}
