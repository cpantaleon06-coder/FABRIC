// Run with node handoff.test.mjs from apps/web. Bundle TSX in memory.
import assert from "node:assert/strict";
import {build} from "vite";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import {writeFile,unlink} from "node:fs/promises";
const bundle = await build({configFile:false,logLevel:"error",esbuild:{jsx:"automatic"},build:{
 write:false,lib:{entry:"src/AgentDesk.tsx",formats:["es"]},rollupOptions:{external:["react","react/jsx-runtime"]}}});
const temp = new URL("./.desk-"+crypto.randomUUID()+".mjs",import.meta.url);
await writeFile(temp,bundle[0].output[0].code,{flag:"wx"});
try {
 const {AgentDesk} = await import(temp.href);
 const {handoff,partnerCheck,capture} = await import("./src/handoff.ts");
 const allow={type:"consent",hash:"a",data:{origin:"localhost:4174",decision:"allow",grant_id:"grant"}};
 const remote={network:"ostrava_belts",peerOrigin:"localhost:4174",kind:"remote_call",phase:"start",id:"r"};
 const tool={kind:"tool",phase:"end",parent:"r",id:"t",origin:remote.peerOrigin,tool:"website_get_lead_time",toolKind:"website",status:"ok",args:{sku:"LM-330"},resultPreview:JSON.stringify({status:"succeeded",result:{ok:true,sku:"LM-330",lead_time_days:9}})};
 const evidence=capture([remote,tool],remote,"LM-330");
 assert.ok(evidence);
 assert.equal(capture([remote,tool],remote,"LM-410"),null);
 assert.equal(capture([remote,{...tool,parent:"other"}],remote,"LM-330"),null);
 assert.equal(capture([remote,{...tool,args:{sku:"LM-410"}}],remote,"LM-330"),null);
 assert.equal(capture([remote,tool,tool],remote,"LM-330"),null);
 const op={type:"operation",hash:"b",data:{kind:"remote_agent",grant_id:"grant",evidence,target:"http://localhost:4174/ostrava_belts",outcome:"confirmed"}};
 const check=(...events)=>partnerCheck.run({}, {events}).pass;
 assert.equal(check(allow,op),true);
 assert.equal(check(allow,op,op),false);
 assert.equal(check(allow,{...op,data:{...op.data,grant_id:"different"}}),false);
 assert.equal(check(allow,{...op,data:{...op.data,evidence:{...evidence,days:14}}}),false);
 const fixture={schema:"fabric.receipt/1",execution_id:"example",events:[allow,op].map((e,seq)=>({...e,seq,execution_id:"example"})),result:{status:"COMPLETED",payload:{text:'{"sku":"LM-330","lead_time_days":9}'}}};
 const {spawnSync}=await import("node:child_process");
 if(process.env.BENCH) await writeFile("../../packages/verify-python/example.json",JSON.stringify(fixture));
 for(const [value,expected] of [[fixture,0],[{...fixture,events:[]},1],[{...fixture,result:{...fixture.result,payload:{text:"9"}}},1]]) {
   const out=spawnSync("python3",["-c","import sys; sys.path.insert(0, '../../packages/verify-python'); import check; sys.exit(int(not check.audit(check.load(sys.argv[1]))))",JSON.stringify(value)]);
   if(out.status!==expected) throw Error(String(out.stderr));
 }
 assert.equal(check(op,allow),false);
 assert.equal(check(allow),false);
 assert.equal(check({ ...allow,data:{...allow.data,decision:"decline"}},op),false);
 assert.equal(check(allow,{...op,data:{...op.data,outcome:"unknown"}}),false);
 assert.equal(check(allow,{...op,data:{...op.data,target:"https://other.example/ostrava_belts"}}),false);
 assert.equal(handoff.grade('{"sku":"LM-330","lead_time_days":9}').verdict,"PASS");
 assert.equal(handoff.grade('{"sku":"LM-330","lead_time_days":"9"}').verdict,"FAIL");
 assert.equal(handoff.grade("9").verdict,"FAIL");
 const row={runtime:{id:"oaw-browser"},execution_id:"abc",exam_id:handoff.id,events:[allow,op],completed_at:null};
 const render=r=>renderToStaticMarkup(createElement(AgentDesk,{rows:[r]}));
 assert.match(render(row),/Open run abc/);
 assert.match(render(row),/before you try again/);
 assert.match(render(row),/localhost:4174\/ostrava_belts/);
 assert.doesNotMatch(render({...row,runtime:{id:"direct"}}),/Open run abc/);
 assert.doesNotMatch(render({...row,exam_id:"E2-lookup",events:[]}),/Open run abc/);
 console.log("Web and Python checks passed");
} finally {await unlink(temp)}
