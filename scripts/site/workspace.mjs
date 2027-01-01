// Prepare just the workspace for Pages. The regression sites remain separate.
import {cpSync,readFileSync,writeFileSync,rmSync,readdirSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {siteOrigin,headersFile} from "./host-sites.mjs";
import assert from "node:assert/strict";
import {registerActions} from "../../apps/web/workspace/site-actions.js";
const origin=siteOrigin(process.argv[2]);
process.chdir(fileURLToPath(new URL("../../",import.meta.url)));
const out=".cache/workspace";
rmSync(out,{recursive:true,force:true});
cpSync("apps/web/workspace",out,{recursive:true});
for(const f of ["index.html","assets","runtime"]) cpSync("apps/web/dist/"+f,out+"/"+f,{recursive:true});
const path=out+"/agent-manifest.json";
const manifest=JSON.parse(readFileSync(path,"utf8"));
manifest.llm_router.base_url=origin+"/api/v1";
writeFileSync(path,JSON.stringify(manifest,null,2));
// The installer is there only when this build gets a packaged CLI; the page looks for it before it shows its command.
if(process.argv[3]) {
  cpSync(process.argv[3],out+"/fabric-cli.tgz");
  writeFileSync(out+"/install.sh",readFileSync("apps/web/install.sh","utf8").replace("__SITE__",origin));
}
cpSync("apps/web/model-service.js",out+"/_worker.js");
writeFileSync(out+"/_routes.json",JSON.stringify({version:1,include:["/api/*"],exclude:[]}));
writeFileSync(out+"/_headers",headersFile(["agent-manifest.json","workspace.network.json"]));
writeFileSync(out+"/404.html",'<a href="/">Return to Fabric</a>');
assert.deepEqual(readdirSync(out).filter(p=>p.endsWith(".network.json")),["workspace.network.json"]);
let action;
registerActions({register:a=>{action=a}});
assert.equal(action.name,manifest.actions.agentTools[0]);
assert.equal((await action.execute({text:"Árbol",phrase:"Ár"})).found,true);
assert.equal((await action.execute({text:"Árbol",phrase:"ár"})).found,false);
assert.equal((await action.execute({text:"Árbol",phrase:" "})).ok,false);
console.log("Workspace prepared for",origin);
