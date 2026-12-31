// Real browser and partner origins. The scripted model guesses the correct
// answer even after denial. Only an authorized lookup may supply evidence.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {checker,launch,openTools,routeModel,saveKey,toolCall,WEB} from "./lib.mjs";

const {check,finish,fail}=checker();
const browser=await launch();
try {
  for (const mode of ["deny","once"]) {
    const context=await browser.newContext({acceptDownloads:true});
    await openTools(context);
    let partnerCalls=0, sends=0, dialogs=[], calls=0;
    await routeModel(context,body=>{
      const partner=body.messages.some(m=>m.role==="system" && JSON.stringify(m).includes("order desk of Ostrava Belts"));
      const tool=body.messages.find(m=>m.role==="tool");
      calls++;
      if (partner) {
        partnerCalls++;
        return tool ? {content:tool.content} : toolCall("website_get_lead_time",{sku:"LM-330"},calls);
      }
      if (tool) return {content:'{"sku":"LM-330","lead_time_days":9}'};
      const params=body.tools.find(t=>t.function.name==="ostrava_belts")?.function.parameters;
      const key=params?.required?.[0] ?? Object.keys(params?.properties??{})[0] ?? "request";
      return toolCall("ostrava_belts",{[key]:"What is the lead time for LM-330?"},calls);
    });
    const page=await context.newPage();
    page.on("dialog",async d=>{dialogs.push(d.message());await d.dismiss();});
    await saveKey(page,WEB+"?lab","fabric-e2e-fake-key-42");
    await page.locator("#workbench").getByText("Healthy: runtime files reachable").waitFor();
    page.on("request",req=>{if(new URL(req.url()).host==="localhost:4174") sends++;});
    await page.getByRole("button",{name:"Prepare the question"}).click();
    const choice=page.locator("#workbench fieldset select");
    await choice.selectOption(mode);
    await page.getByRole("button",{name:"Run the test"}).click();
    const download=page.getByRole("button",{name:"Download receipt"});
    await download.waitFor({timeout:60000});
    const [dl]=await Promise.all([page.waitForEvent("download"),download.click()]);
    const receipt=JSON.parse(readFileSync(await dl.path(),"utf8"));
    const decisions=receipt.events.filter(e=>e.type==="consent").map(e=>e.data);
    const remote=receipt.events.filter(e=>e.type==="operation" && e.data.kind==="remote_agent");
    assert.equal(await choice.inputValue(),"ask");
    // Provenance inspection asks separately. Reject that read and require
    // zero additional consent prompts for the preapproved partner request.
    assert.deepEqual(dialogs, mode==="deny" ? [] : [
      "Read public files from http://localhost:4174? Fabric sends a plain request for its published files, with no key, no chat and no cookies."
    ]);
    assert.equal(decisions.length,1);
    assert.equal(decisions[0].mode,mode);
    if (mode==="deny") {
      assert.equal(decisions[0].decision,"decline");
      assert.equal(sends+partnerCalls+remote.length,0);
      assert.equal(receipt.verification.technical_status,"VERIFICATION_FAILED");
    } else {
      assert.equal(decisions[0].decision,"allow");
      assert.ok(sends>0 && partnerCalls>0);
      assert.equal(remote.length,1);
      assert.ok(decisions[0].grant_id);
      assert.equal(remote[0].data.grant_id,decisions[0].grant_id);
      assert.equal(remote[0].data.evidence.sku,"LM-330");
      assert.equal(remote[0].data.evidence.days,9);
      assert.equal(receipt.verification.technical_status,"DETERMINISTICALLY_VERIFIED");
    }
    check(mode==="deny" ? "a blocked partner is never contacted, and a guessed answer does not pass" : "one exact request is allowed once, and the receipt ties the answer to the partner's result",true);
    await context.close();
  }
} catch (error) {
  console.log(`ERROR ${error.message.split("\n")[0]}`);
  fail();
} finally {
  await browser.close();
}
process.exit(finish());
