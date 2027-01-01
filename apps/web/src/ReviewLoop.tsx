import {useState} from "react";
import {AgentError,assess} from "./capabilities.ts";
import {reviewLoop,type Round,type LoopOptions} from "./reviewLoop.ts";

type Props=Pick<LoopOptions,"original"|"goal"|"required"|"minimum"|"roles"|"request"> & {
  names:string[];busy:boolean;ready:boolean;gate:boolean;
  begin:()=>AbortSignal;end:()=>void;accept:(draft:string)=>void;
};

export function ReviewLoop(p:Props){
  const [chosen,choose]=useState<number[]>([]);
  const [count,setCount]=useState(3);
  const [history,setHistory]=useState<Round[]>([]);
  const [status,setStatus]=useState("");
  const [running,setRunning]=useState(false);
  const [calls,setCalls]=useState(0);
  const [base,setBase]=useState("");
  async function start(){
    if(p.busy||running||!chosen.length) return;
    const signal=p.begin();
    setRunning(true);setHistory([]);setStatus("");setBase(p.original);setCalls(0);
    try {
      const reason=await reviewLoop({...p,reviewers:chosen,rounds:count,signal,
        update:r=>setHistory(old=>[...old.filter(x=>x.number!==r.number),r]),
        request:(i,text,s)=>{
          setCalls(n=>n+1);
          return p.request(i,text,s);
        },
        approve:p.gate?async r=>confirm("Round "+r.number+" · Send feedback to the editor?\n"+
          r.votes.map(v=>p.names[v.role]+" — "+(v.change||"Approved")).join("\n")):undefined
      });
      setStatus(reason);
    } catch(e){
      setStatus(signal.aborted?"Stopped.":e instanceof AgentError?e.message:"Review interrupted. Check the provider and remaining calls.");
    } finally {setRunning(false);p.end()}
  }
  return <details className="adaptive">
    <summary>Adaptive review</summary>
    <p className="note">Selected roles receive the full draft, task, criteria and their instructions. The draft may include document excerpts. No tools or saved memory are sent separately.</p>
    <fieldset disabled={p.busy}>
      {p.names.slice(0,-1).map((name,i)=><label key={name}>
        <input type="checkbox" checked={chosen.includes(i)}
          onChange={e=>choose(e.target.checked?[...chosen,i]:chosen.filter(j=>j!==i))}/> Invite {name}
      </label>)}
      <label>Round limit <select value={count} onChange={e=>setCount(Number(e.target.value))}>
        {[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}
      </select></label>
      <button disabled={!chosen.length||!p.ready} onClick={()=>void start()}>Start review</button>
    </fieldset>
    <p className="note">Up to {chosen.length?(chosen.length+1)*count:0} calls against existing budgets. Only roles requesting changes return after a split vote. Proposals are temporary.</p>
    <p role="status">{running?"Reviewing…":status} {calls>0 && " · "+calls+" requests attempted"}</p>
    {history.map(r=><section key={r.number}>
      <h3>Round {r.number}</h3>
      {r.votes.map(v=><p key={v.role}><strong>{p.names[v.role]}</strong> · {v.change||"Approved this draft"}</p>)}
      {r.candidate && <>
        <p>{assess(r.candidate,{minimum:p.minimum},p.required).passed?"Local checks passed":"Unmet criteria"}</p>
        <textarea readOnly rows={6} aria-label={"Proposal "+r.number} value={r.candidate}/>
        <button disabled={p.busy||base!==p.original} onClick={()=>p.accept(r.candidate!)}>Save round {r.number} as a copy</button>
      </>}
    </section>)}
  </details>
}
