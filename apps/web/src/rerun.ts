// Re-run an exam capsule's check on the visitor's own model, in this browser, with the
// official runtime and the visitor's own key (or the model the site pays for, when it does),
// then grade it with the same fixed code.
import { capsuleFromExamRun, examFor, runExamOnEngine, withAgentModel, withNetwork, type Capsule } from "@fabric/core";

export class CannotRerun extends Error {}

export type Repair = { agent: string; model: string; parent: Capsule };

// booted: the engine the page's assistant started with; it holds the visitor's key and model.
// repair: substitute one agent's model, approved by the visitor; the result's parent is `repair.parent`.
export async function rerunOnMyModel(author: Capsule, booted: any, repair?: Repair): Promise<Capsule> {
  const found = await examFor(author);
  if (!found.exam) throw new CannotRerun(found.reason);
  const hasKey = !!booted?.byokKey && booted.byokKey !== "demo";
  if (!hasKey && !booted?.publisherFundedLLM) throw new CannotRerun("add your AI provider key in AI model settings first");
  if (author.check.kind !== "exam") throw new CannotRerun("not an exam check");
  const name = author.check.network_url.replace(/\/+$/, "").split("/").pop();
  const base = new URL("./", document.baseURI).href;
  const manifest = await (await fetch(new URL("agent-manifest.json", base))).json();
  const net = manifest.networks.find((n: any) => n.name === name);
  // shortcut: only this site's own networks are re-run; a partner's network would need its consent card first.
  if (!net) throw new CannotRerun(`this site does not publish the ${name} network`);
  const hoconUrl = new URL(net.hocon, base).href;
  const network = await (await fetch(hoconUrl)).json();
  const myModel = booted.modelOverride || network.llm_config?.model_name || "this site's default model";
  const { Engine } = await import(/* @vite-ignore */ new URL("runtime/engine.js", base).href);
  // The visitor's model overrides every agent's model in the runtime, so a repair makes it the
  // network default instead, then substitutes the one agent.
  const ran = repair ? withAgentModel({ ...network, llm_config: { ...network.llm_config, model_name: myModel } }, repair.agent, repair.model) : network;
  const engine = new Engine({ originUrl: base, byokKey: booted.byokKey, routerOverride: booted.routerOverride, modelOverride: repair ? "" : booted.modelOverride });
  const run = await withNetwork(hoconUrl, ran, () => runExamOnEngine(engine, found.exam!, { secrets: [booted.byokKey] }));
  const router = engine.top?.llm?.baseUrl; // the one this run called
  return capsuleFromExamRun(found.exam, run, {
    network: ran,
    networkUrl: base + name,
    model: myModel,
    provider: router ? new URL(router).host : undefined,
    author: { agent: "fabric-web" },
    parent: repair ? repair.parent.digest : author.digest,
    ...(repair ? { claim: `Repair: with ${repair.agent} on ${repair.model}, the ${name} network passes exam ${found.exam.id} on ${myModel}.` } : {}),
  });
}
