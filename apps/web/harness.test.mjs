import test from "node:test";
import assert from "node:assert/strict";
import {agents,execute,prompt} from "./src/harness.ts";
import {restoreProject} from "./src/project.ts";

function fixture(){
  const p=restoreProject({goal:"goal",roles:["first","second","third","editor"],notes:"document",answers:["","","",""]});
  p.agents=agents(p);
  p.agents[1].after=[0];
  p.agents[1].document=false;
  p.agents[1].context="private role";
  const controls=new Map(),events=[],calls=[];
  return {project:p,controls,events,calls,signal:new AbortController().signal,
    event:(i,state)=>events.push([i,state]),commit:async(i,text)=>{p.answers[i]=text},
    invoke:async(i,text)=>{calls.push(i);return {content:"answer"+i,finishReason:"stop",model:"test"}}};
}
test("role context isolation and import validation",()=>{
 const {project:p}=fixture();
 assert.ok(!prompt(p,1).includes("document"));
 assert.ok(!prompt(p,0).includes("private role"));
 assert.deepEqual(restoreProject(p).agents,p.agents);
 p.agents[1].after=[2];assert.throws(()=>restoreProject(p));
 p.agents[1].after=[1];assert.throws(()=>restoreProject(p));
});
test("bounded concurrency, handoff and explicit approval",async()=>{
 const o=fixture();o.project.reviewGate=true;
 let active=0,peak=0;
 await execute({...o,invoke:async(i,text)=>{
   peak=Math.max(peak,++active);
   await new Promise(r=>setTimeout(r,5));active--;
   if(i===1) assert.ok(text.includes("answer0"));
   return o.invoke(i,text);
 }});
 assert.equal(peak,2);assert.deepEqual(o.calls,[0,2,1]);
 await execute({...o,target:3});assert.deepEqual(o.calls,[0,2,1,3]);
});
test("cancel ignores late completion and resumes only missing work",async()=>{
 const o=fixture();
 await execute({...o,invoke:async(i,text)=>{if(i===0)o.controls.get(i).abort();return o.invoke(i,text)}});
 assert.deepEqual(o.project.answers,["","","answer2",""]);
 assert.ok(o.events.some(([i,s])=>i===0&&s==="Cancelled"));
 await execute(o);assert.deepEqual(o.calls,[0,2,0,1,3]);
});
test("save errors and partial replies block downstream work",async()=>{
 const o=fixture();
 await execute({...o,commit:async()=>{throw Error()},invoke:async(i,text)=>({...await o.invoke(i,text),finishReason:i===0?"length":"stop"})});
 assert.deepEqual(o.calls,[0,2]);
 assert.equal(o.events.filter(([,s])=>s==="Blocked").length,2);
});
test("team stop prevents new dispatch",async()=>{
 const o=fixture(), c=new AbortController();
 await execute({...o,signal:c.signal,invoke:async(i,text)=>{c.abort();return o.invoke(i,text)}});
 assert.deepEqual(o.calls,[0]);assert.equal(o.controls.size,0);
});

import {solve,assess,debit,left} from "./src/capabilities.ts";
import {revised} from "./src/project.ts";
function session(index=3){
 const {project}=fixture();
 const team=project.agents,log=[],calls=[];
 return {index,project,team,text:"brief",signal:new AbortController().signal,log,calls,
  note:s=>log.push(s),reserve:async i=>{team[i]=debit(team,i)[i]},
  chat:async(i,text,tools)=>{calls.push({i,text,tools});return {content:"done",finishReason:"stop"}}};
}
const request=(name,args)=>({finishReason:"tool_calls",toolCalls:[{function:{name,arguments:JSON.stringify(args)}}]});
test("memory is scoped to the role and retained by restore and revision",()=>{
 const {team,project}=session();
 team[1].memory="saved memo";team[1].spent=2;
 const copy=restoreProject(JSON.parse(JSON.stringify(project)));
 assert.equal(left(copy.agents[1]),3);
 assert.ok(prompt(copy,1).includes("saved memo"));
 assert.ok(!prompt(copy,0).includes("saved memo"));
 const next=revised(copy);
 assert.equal(left(next.agents[1]),5);
 assert.ok(prompt(next,1).includes("saved memo"));
});
test("forged search without document access is denied",async()=>{
 const s=session(1);s.team[1].search=true;
 await assert.rejects(solve({...s,chat:async()=>request("find_text",{phrase:"doc"})}),/denied/);
 assert.equal(left(s.team[1]),4);
});
test("search and draft checks feed bounded observations back",async()=>{
 const s=session(0); Object.assign(s.team[0],{search:true,inspect:true,minimum:2});
 let n=0;
 await solve({...s,chat:async(...args)=>++n===1?request("find_text",{phrase:"doc"}):n===2?request("check_draft",{draft:"one"}):s.chat(...args)});
 assert.match(s.calls[0].text,/"lines":\[1\]/);
 assert.match(s.calls[0].text,/"passed":false/);
 assert.equal(assess("hello world",{minimum:2},"hello").passed,true);
 assert.equal(assess("hello world",{minimum:2},"Hello").passed,false);
});
test("two-sided consultation charges both roles and cannot recursively delegate",async()=>{
 const s=session();s.team[3].consult=true;s.team[0].consult=true;s.project.answers[0]="prior";s.text="editor only";
 let n=0;
 await solve({...s,chat:async(...args)=>++n===1?request("consult",{role:"1"}):s.chat(...args)});
 assert.equal(left(s.team[0]),4);assert.equal(left(s.team[3]),3);
 assert.deepEqual(s.calls[0].tools,[]);assert.ok(!s.calls[0].text.includes("editor only"));
 assert.match(s.calls[1].text,/critique/);
 const denied=session();denied.team[3].consult=true;
 await assert.rejects(solve({...denied,chat:async()=>request("consult",{role:"1"})}),/denied/);
});
test("no dispatch after exhausted budget, including retries",async()=>{
 const s=session();s.team[3].limit=1;
 await assert.rejects(solve({...s,chat:async()=>{throw Error("network")}}),/network/);
 await assert.rejects(solve(s),/budget/);assert.equal(s.calls.length,0);
 s.team[3].limit=-1;assert.throws(()=>restoreProject(s.project));
});

import {reviewLoop} from "./src/reviewLoop.ts";
function loop(){
 const calls=[],history=[];
 return {calls,history,goal:"goal",required:"keep",minimum:1,original:"keep A",roles:["writer","critic","editor"],
  rounds:3,reviewers:[0,1],signal:new AbortController().signal,update:r=>history.push(r),
  request:async(i,text)=>{
    calls.push(i);
    if(i===2) return "keep B";
    return JSON.stringify(i===1&&!text.includes("keep B")?{decision:"revise",change:"clarify"}:{decision:"approve"});
  }};
}
test("split vote requires all reviewers on the revised text",async()=>{
 const l=loop();
 assert.match(await reviewLoop(l),/approved/);
 assert.deepEqual(l.calls.slice(0,3),[0,1,2]);assert.deepEqual(l.calls.slice(3).sort(),[0,1]);
 assert.equal(l.original,"keep A");
});
test("approval gate and bounded routing",async()=>{
 const l=loop();
 assert.match(await reviewLoop({...l,approve:async()=>false}),/declined/);
 assert.deepEqual(l.calls,[0,1]);
 await assert.rejects(reviewLoop({...l,reviewers:[2]}));
 await assert.rejects(reviewLoop({...l,rounds:6}));
});
test("reject malformed votes, repetition and local regressions",async()=>{
 const l=loop();
 await assert.rejects(reviewLoop({...l,request:async()=>"invalid"}),/JSON/);
 for(const [candidate,reason] of [["keep   A",/Repeated/],["lost",/Discarded/]]){
   assert.match(await reviewLoop({...l,request:async(i,t)=>i===2?candidate:l.request(i,t)}),reason);
 }
 assert.ok(!l.history.some(r=>r.candidate));
});
test("stop discards late reviews and prevents the editor call",async()=>{
 const l=loop(),control=new AbortController();
 await assert.rejects(reviewLoop({...l,signal:control.signal,request:async(i,t)=>{
   const v=await l.request(i,t);control.abort();return v;
 }}));
 assert.ok(!l.calls.includes(2));
});
test("one round cannot silently approve a new draft",async()=>{
 const l=loop();
 assert.match(await reviewLoop({...l,rounds:1}),/limit/);
 assert.equal(l.history.at(-1).candidate,"keep B");
});

import {route} from "./src/reviewLoop.ts";
test("automatic routing learns objection order and resets without changing membership",()=>{
 const stats=new Map();
 assert.equal(route([0,1],"auto",stats).width,2);
 stats.set(1,{reviews:3,revisions:3,ms:60});
 stats.set(0,{reviews:3,revisions:0,ms:600});
 const plan=route([0,1],"auto",stats);
 assert.deepEqual(plan.order,[1,0]);assert.equal(plan.width,1);
 assert.equal(route([0,1],"parallel",stats).width,2);
 assert.deepEqual(route([0],"auto",stats).order,[0]);
});
test("a prior approval cannot conceal a new objection",async()=>{
 const l=loop();
 const reason=await reviewLoop({...l,request:async(i,t)=>{
   if(i===0 && t.includes("keep B")) return JSON.stringify({decision:"revise",change:"regression"});
   return l.request(i,t);
 }});
 assert.match(reason,/Repeated/);
 assert.ok(!l.history.some(r=>r.approved));
});
test("invalid source skips paid reviews until eligible",async()=>{
 const l=loop();
 await reviewLoop({...l,original:"A"});
 assert.deepEqual(l.calls,[2,0,1]);
 assert.equal(l.history[0].deferred,2);
});
test("economy defers work only on rejected drafts",async()=>{
 const l=loop();
 await reviewLoop({...l,mode:"economy",reviewers:[1,0]});
 assert.deepEqual(l.calls,[1,2,1,0]);
 assert.equal(l.history.at(-1).approved,true);
});
test("missing reviewer budget prevents partial dispatch",async()=>{
 const l=loop();
 await assert.rejects(reviewLoop({...l,remaining:[1,0,1]}),/budget/);
 assert.deepEqual(l.calls,[]);
});

import {checkHostedSize} from "./src/capabilities.ts";
test("hosted preflight includes UTF-8 and tool schemas before debiting",async()=>{
 const s=session(0);
 s.team[0].inspect=true;
 await assert.rejects(solve({...s,text:"é".repeat(16000),reserve:async(i,input,tools)=>{
   checkHostedSize("test",input,tools);
   await s.reserve(i);
 }}),/32,000/);
 assert.equal(s.calls.length,0);
 assert.equal(left(s.team[0]),5);
 assert.throws(()=>checkHostedSize("test","ok",[{description:"A".repeat(32000)}]));
 checkHostedSize("test","ok",[]);
});

test("automatic groups objections before the last available rewrite",async()=>{
 const l=loop();
 const samples=new Map([[1,{reviews:2,revisions:2,ms:10}]]);
 await reviewLoop({...l,rounds:4,samples,remaining:[3,3,1]});
 assert.deepEqual(l.calls.slice(0,2).sort(),[0,1]);
 assert.equal(l.history.at(-1).approved,true);
});
test("multiple prior critics trigger complete feedback collection",async()=>{
 const l=loop();
 const samples=new Map([0,1].map(i=>[i,{reviews:1,revisions:1,ms:20}]));
 await reviewLoop({...l,rounds:5,samples,reviewers:[1,0]});
 assert.equal(l.history[0].deferred,0);
 assert.match(l.history[0].routing,/Collect all/);
});

// Role 0 watches the price, role 1 the style. The editor's replies are given in order.
async function change(o){
 const l=loop(),edits=[...o.edits],seen=[];
 const reason=await reviewLoop({...l,required:"",original:"price 300, long",rounds:5,mode:"economy",...o.options,request:async(i,t)=>{
   const {draft,your_earlier_review:old}=JSON.parse(t.split("\nData: ")[1]);
   l.calls.push(i);seen.push({i,draft,old});
   return i===2?edits.shift():JSON.stringify(o.votes[i](draft));
 }});
 return {...l,reason,seen};
}
const approve=(...relies_on)=>({decision:"approve",relies_on}),revise=change=>({decision:"revise",change});
const style=ok=>d=>d.includes(ok)?approve(ok):revise("shorter");
test("an approval that the change did not touch waits, and checks the final text",async()=>{
 const r=await change({edits:["price 300, medium","price 300, short"],votes:[()=>approve("price  300"),style("short")]});
 assert.deepEqual(r.calls,[0,1,2,1,2,1,0]);
 assert.deepEqual(r.history.find(x=>x.number===2).kept,[0]);
 assert.deepEqual(r.seen.at(-1),{i:0,draft:"price 300, short",old:{approved:true,relied_on:["price 300"]}});
 assert.equal(r.history.at(-1).approved,true);
});
test("an approval that the change touched ends at once",async()=>{
 const price=d=>d.includes("price 300")?approve("price 300"):revise("the price is wrong");
 const r=await change({edits:["price 900, short","price 300, short"],votes:[price,style("short")]});
 assert.deepEqual(r.history.find(x=>x.candidate==="price 900, short").lapsed,[0]);
 assert.ok(r.seen.some(x=>x.i===0 && x.draft==="price 900, short"));
 assert.ok(!r.history.some(x=>x.approved && x.draft!=="price 300, short"));
 assert.match(r.reason,/approved/);
});
test("the final check can still reject what the passages did not show",async()=>{
 const votes=[d=>d.includes("free")?revise("it is not free"):approve("price 300"),style("short")];
 const r=await change({edits:["price 300, short, free","price 300, short"],votes});
 assert.deepEqual(r.history.find(x=>x.candidate).lapsed,[]);
 assert.equal(r.history.find(x=>x.number===2).approved,false);
 assert.equal(r.history.at(-1).draft,"price 300, short");assert.equal(r.history.at(-1).approved,true);
});
test("an approval with no passage, or an invented one, is not kept",async()=>{
 for(const answer of [{decision:"approve"},approve("price 500"),approve(7)]){
   const r=await change({edits:["price 300, short"],votes:[()=>answer,style("short")]});
   assert.deepEqual(r.history.find(x=>x.candidate).lapsed,[0]);
   assert.match(r.reason,/approved/);
 }
});
