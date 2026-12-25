// Re-run an exam capsule's check on the visitor's own model, in this browser, with the
// official runtime and the visitor's own key, then grade it with the same fixed code.
import { capsuleFromExamRun, examFor, runExamOnEngine, type Capsule } from "@fabric/core";

export class CannotRerun extends Error {}

// booted: the engine the page's assistant started with; it holds the visitor's key and model.
export async function rerunOnMyModel(author: Capsule, booted: any): Promise<Capsule> {
  const found = await examFor(author);
  if (!found.exam) throw new CannotRerun(found.reason);
  if (!booted?.byokKey || booted.byokKey === "demo") throw new CannotRerun("add your AI provider key in AI model settings first");
  if (author.check.kind !== "exam") throw new CannotRerun("not an exam check");
  const name = author.check.network_url.replace(/\/+$/, "").split("/").pop();
  const base = new URL("./", document.baseURI).href;
  const manifest = await (await fetch(new URL("agent-manifest.json", base))).json();
  const net = manifest.networks.find((n: any) => n.name === name);
  // shortcut: only this site's own networks are re-run; a partner's network would need its consent card first.
  if (!net) throw new CannotRerun(`this site does not publish the ${name} network`);
  const network = await (await fetch(new URL(net.hocon, base))).json();
  const { Engine } = await import(/* @vite-ignore */ new URL("runtime/engine.js", base).href);
  const engine = new Engine({ originUrl: base, byokKey: booted.byokKey, routerOverride: booted.routerOverride, modelOverride: booted.modelOverride });
  const run = await runExamOnEngine(engine, found.exam, { secrets: [booted.byokKey] });
  const router = engine.routerOverride || manifest.llm_router?.byok_router || "";
  return capsuleFromExamRun(found.exam, run, {
    network,
    networkUrl: base + name,
    model: engine.modelOverride || network.llm_config?.model_name || "this site's default model",
    provider: router ? new URL(router).host : undefined,
    author: { agent: "fabric-web" },
    parent: author.digest,
  });
}
