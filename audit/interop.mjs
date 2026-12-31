// Node signs with the production FABRIC implementation. Python only receives JSON.
import assert from "node:assert/strict";
import {mkdtempSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {sha256, canonicalJson} from "../packages/core/src/index.ts";
import {EventLog, buildReceipt, signReceipt, generateSigningKey, verifyReceipt} from "../packages/exec/src/index.ts";

const dir = mkdtempSync(join(tmpdir(),"fabric-audit-"));
const file = join(dir,"receipt.json");
const keys = await generateSigningKey();
const log = new EventLog("sample");
const envelope = {execution_id:"sample", network:{name:"catalog",manifest_url:"https://example.org/agent-manifest.json"},
  network_hash:await sha256("catalog"), artifact_hash:await sha256("artifact"), initiating_origin:"https://example.org"};
await log.append("envelope","browser",envelope);
await log.append("state","browser",{status:"COMPLETED","🧵":"México","２":1});
const text = "Consulta de catálogo";
const result = {execution_id:"sample",status:"COMPLETED",agent:{network:"catalog"},artifact:{hash:envelope.network_hash,version:"1"},
  result_id:"res",runtime:{id:"browser",version:"1"},errors:[],evidence:[log.events[0].hash],payload:{text},payload_hash:await sha256(text)};
const report = {claims:[],oracles:[],provenance:[],human_review:{decision:"NOT_REVIEWED"},stages:[],status:"RECEIVED",technical_status:"RECEIVED"};
const receipt = await signReceipt(await buildReceipt({envelope,result,report,input:"consulta",events:log.events}),keys);
const pin = receipt.signature.key_id;
function check(value,expected,trust=pin) {
  writeFileSync(file,typeof value === "string" ? value : JSON.stringify(value));
  const p = spawnSync("python3",["audit/verify.py",file,...(trust ? ["--trust-key",trust] : [])],{encoding:"utf8"});
  assert.equal(p.status,expected,p.stderr || p.stdout);
  assert.equal(p.stdout.trim().split(" ")[0],["VALID_PINNED","INVALID_OR_UNSUPPORTED","VALID_UNTRUSTED"][expected]);
}
try {
  assert.ok((await verifyReceipt(receipt)).valid);
  check(receipt,0);
  check(receipt,2,null);
  check(receipt,2,await sha256("other"));
  check({...receipt,signature:null},1);
  check({...receipt,uncertain:[]},1);
  check({...receipt,signature:{...receipt.signature,value:"A".repeat(86)}},1);
  check('{"schema":"duplicate",'+JSON.stringify(receipt).slice(1),1);
  const {signature,receipt_hash,...body}=structuredClone(receipt);
  body.events[1].prev_hash=null;
  check(await signReceipt({...body,receipt_hash:await sha256(canonicalJson(body))},keys),1);
  console.log("8 Python receipt checks passed");
} finally { rmSync(dir,{recursive:true,force:true}); }
