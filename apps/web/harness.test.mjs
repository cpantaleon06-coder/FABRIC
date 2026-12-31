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
