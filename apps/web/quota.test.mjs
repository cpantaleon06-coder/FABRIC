import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import service from "./model-service.js";
const db=new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../../scripts/site/quota.sql",import.meta.url),"utf8"));
const QUOTA={prepare:sql=>({bind:(...args)=>({run:async()=>({success:true,meta:db.prepare(sql).run(...args)})})})};
let calls=0;
const env={QUOTA,QUOTA_SECRET:"synthetic-test-secret",REQUIRE_QUOTA:"1",AI:{run:async()=>({id:++calls})}};
const body=JSON.stringify({model:"@cf/openai/gpt-oss-20b",messages:[{role:"user",content:"hi"}]});
const post=async (opts={},data=body,headers={})=>(await service.fetch(new Request("https://main.test/api/v1/chat/completions",
  {method:"POST",headers:{"CF-Connecting-IP":"2001:db8::1",...headers},body:data}),{...env,...opts})).status;
assert.equal(await post({QUOTA:null}),503);
assert.equal(await post({QUOTA_SECRET:""}),503);
assert.equal(await post({},body,{"Sec-Fetch-Site":"cross-site"}),403);
assert.equal(await post({},"é".repeat(16001)),413);
for (const result of [{success:false},{success:true,meta:{changes:2}},null]) {
  const broken={prepare:()=>({bind:()=>({run:async()=>result})})};
  assert.equal(await post({QUOTA:broken}),503);
}
assert.equal(await post({QUOTA:{prepare(){throw Error("offline")}}}),503);
assert.equal(await post({},body.padEnd(32001)),413);
assert.equal(calls,0);
const statuses=await Promise.all(Array.from({length:105},()=>post()));
assert.equal(statuses.filter(s=>s===200).length,100);
assert.equal(statuses.filter(s=>s===429).length,5);
assert.equal(await post({},body,{"CF-Connecting-IP":"2001:db8:0:0:1::2"}),429);
assert.equal(await post({},body,{"CF-Connecting-IP":"192.0.2.2"}),200);
assert.equal(calls,101);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fabric_quota").get().n,2);
assert.equal(await post({},body.padEnd(32000),{"CF-Connecting-IP":"192.0.2.3"}),200);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fabric_quota WHERE visitor LIKE '%192.0.2.%'").get().n,0);
db.close();
console.log("Quota checks passed on SQLite");
