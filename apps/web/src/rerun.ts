// Re-run an exam capsule's check in this browser, with the official runtime and the visitor's own
// key (or the model the site pays for, when it does), then grade it with the same fixed code.
import { capsuleFromExamRun, examFor, networkDigest, networkFirst, runExamOnEngine, withAgentModel, withNetwork, type Capsule } from "@fabric/core";

export class CannotRerun extends Error {}

export type Repair = { agent: string; model: string; parent: Capsule };

// A network this site publishes, read once: what the card shows before a re-run is what runs.
export type SiteNetwork = { name: string; site: string; url: string; network: any; digest: string; manifest: any };

export async function siteNetworks(): Promise<SiteNetwork[]> {
  const site = new URL("./", document.baseURI).href;
  const read = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  };
  const manifest = await read(site + "agent-manifest.json");
  return Promise.all(manifest.networks.map(async (n: any) => {
    const url = new URL(n.hocon, site).href;
    const network = await read(url);
    return { name: n.name, site, url, network, digest: await networkDigest(network), manifest };
  }));
}

// A capsule's network_url is the folder that holds the site's manifest, then the network's name.
export function networkRef(networkUrl: string): { site: string; name: string } {
  const url = networkUrl.replace(/\/+$/, "");
  const cut = url.lastIndexOf("/") + 1;
  return { site: url.slice(0, cut), name: url.slice(cut) };
}

// booted: the engine the page's assistant started with; it holds the visitor's key and model.
// target: this site's network with the capsule's network name, as shown to the visitor.
// repair: substitute one agent's model, approved by the visitor; the result's parent is `repair.parent`.
// shortcut: only this site's own networks are re-run; a partner's network would need its consent card first.
export async function rerunOnMyModel(author: Capsule, booted: any, target: SiteNetwork, repair?: Repair): Promise<Capsule> {
  const found = await examFor(author);
  if (!found.exam) throw new CannotRerun(found.reason);
  const hasKey = !!booted?.byokKey && booted.byokKey !== "demo";
  if (!hasKey && !booted?.publisherFundedLLM) throw new CannotRerun("add your AI provider key in AI model settings first");
  const { name, site, url, network, manifest } = target;
  const myModel = booted.modelOverride || network.llm_config?.model_name || "this site's default model";
  const { Engine } = await import(/* @vite-ignore */ new URL("runtime/engine.js", site).href);
  // The visitor's model overrides every agent's model in the runtime, so a repair makes it the
  // network default instead, then substitutes the one agent.
  const ran = repair ? withAgentModel({ ...network, llm_config: { ...network.llm_config, model_name: myModel } }, repair.agent, repair.model) : network;
  const engine = new Engine({ originUrl: site, byokKey: booted.byokKey, routerOverride: booted.routerOverride, modelOverride: repair ? "" : booted.modelOverride });
  const run = await withNetwork(site + "agent-manifest.json", networkFirst(manifest, name), () =>
    withNetwork(url, ran, () => runExamOnEngine(engine, found.exam!, { secrets: [booted.byokKey] })));
  const router = engine.top?.llm?.baseUrl; // the one this run called
  return capsuleFromExamRun(found.exam, run, {
    network: ran,
    networkUrl: site + name,
    model: myModel,
    provider: router ? new URL(router).host : undefined,
    author: { agent: "fabric-web" },
    parent: repair ? repair.parent.digest : author.digest,
    ...(repair ? { claim: `Repair: with ${repair.agent} on ${repair.model}, the ${name} network passes exam ${found.exam.id} on ${myModel}.` } : {}),
  });
}
