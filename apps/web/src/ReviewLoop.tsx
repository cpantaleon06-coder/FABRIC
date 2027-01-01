import {useRef,useState} from "react";
import {AgentError,assess} from "./capabilities.ts";
import {reviewLoop,type Round,type LoopOptions,type Sample,type Mode} from "./reviewLoop.ts";

type Props=Pick<LoopOptions,"original"|"goal"|"required"|"minimum"|"roles"|"request"> & {
  remaining:number[];names:string[];busy:boolean;ready:boolean;gate:boolean;
  begin:()=>AbortSignal;end:()=>void;accept:(draft:string)=>void;
};

export function ReviewLoop(p:Props){
  const samples=useRef(new Map<number,Sample>());
  const [mode,setMode]=useState<Mode>("auto");
  const [elapsed,setElapsed]=useState(0);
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
    const startTime=performance.now();
    setElapsed(0);
    setRunning(true);setHistory([]);setStatus("");setBase(p.original);setCalls(0);
    try {
      const reason=await reviewLoop({...p,mode,samples:samples.current,reviewers:chosen,rounds:count,signal,
        update:r=>setHistory(old=>[...old.filter(x=>x.number!==r.number),r]),
        request:(i,text,s)=>{
          setCalls(n=>n+1);
          return p.request(i,text,s);
        },
        approve:p.gate?async r=>confirm("Round "+r.number+" · "+r.routing+". Send draft and feedback to the editor?\n"+
          r.votes.map(v=>p.names[v.role]+": "+(v.change||"Approved")).join("\n")):undefined
      });
      setStatus(reason);
    } catch(e){
      setStatus(signal.aborted?"Stopped.":e instanceof AgentError?e.message:"Review interrupted. Check the provider and remaining calls.");
    } finally {setElapsed(performance.now()-startTime);setRunning(false);p.end()}
  }
  return <details className="adaptive">
    <summary>Adaptive review</summary>
    <p className="note">Selected roles receive the full draft, task, criteria and their instructions. The draft may include document excerpts. No tools or saved memory are sent separately.</p>
    <fieldset disabled={p.busy}>
      {p.names.slice(0,-1).map((name,i)=><label key={name}>
        <input type="checkbox" checked={chosen.includes(i)}
          onChange={e=>choose(e.target.checked?[...chosen,i]:chosen.filter(j=>j!==i))}/> Invite {name}
      </label>)}
      <label>Strategy <select aria-label="Strategy" value={mode} onChange={e=>setMode(e.target.value as Mode)}>
        <option value="auto">Automatic</option>
        <option value="economy">Sequential</option>
        <option value="parallel">Parallel review</option>
      </select></label>
      <label>Round limit <select value={count} onChange={e=>setCount(Number(e.target.value))}>
        {[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}
      </select></label>
      <button disabled={!chosen.length||!p.ready} onClick={()=>void start()}>Start review</button>
    </fieldset>
    <p className="note">{mode==="auto"?"Uses response times and objections from this task session to choose pairs or individual checks.":mode==="economy"?"Stops at the first objection in each round.":"Requests all invited reviews in pairs."} A change ends the approvals that it touches, and every invited role must approve the same final draft. Proposals are temporary.</p>
    <p className="note">At most {chosen.length?[...chosen,p.names.length-1].reduce((n,i)=>n+Math.min(count,p.remaining[i]),0):0} calls within existing budgets.</p>
    {samples.current.size>0 && <button disabled={p.busy} onClick={()=>{samples.current.clear();setStatus("Scheduling history reset.")}}>Reset scheduling history</button>}
    <p role="status">{running?"Reviewing…":status} {calls>0 && " · "+calls+" requests attempted"} {elapsed>0 && " · "+(elapsed/1000).toFixed(1)+" s elapsed"}</p>
    {base && base!==p.original && <p>Previous review only. The current draft has changed.</p>}
    {history.map(r=><section key={r.number}>
      <h3>Round {r.number}</h3>
      <p>{r.routing} · {r.deferred} deferred</p>
      {r.votes.map(v=><p key={v.role}><strong>{p.names[v.role]}</strong> · {v.ms} ms · {v.change||"Approved this draft"}</p>)}
      {r.kept.map(i=><p key={i}><strong>{p.names[i]}</strong> · Approved an earlier version. What it relied on is still there, so it checks at the end.</p>)}
      {r.lapsed?.map(i=><p key={i}><strong>{p.names[i]}</strong> · Its approval ended: the change touched what it relied on, or it did not say what that was.</p>)}
      {r.candidate && <>
        <p>{history.some(next=>next.draft===r.candidate && next.approved)?"Approved by all invited roles":"Not approved by all roles"}</p>
        <p>{assess(r.candidate,{minimum:p.minimum},p.required).passed?"Local checks passed":"Unmet criteria"}</p>
        <textarea readOnly rows={6} aria-label={"Proposal "+r.number} value={r.candidate}/>
        <button disabled={p.busy||base!==p.original} onClick={()=>p.accept(r.candidate!)}>Save round {r.number} as a copy</button>
      </>}
    </section>)}
  </details>
}
