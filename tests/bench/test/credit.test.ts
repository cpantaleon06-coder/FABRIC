// The credit run's core step: a coalition's network, served in place of the file, reaches the runtime.
import { EXAMS, loadPinnedTop, withoutTools } from "@fabric/core";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { installBrowserShim, ORIGIN, runExam, setUpstreamFetch } from "../src/harness.ts";
import { Engine } from "../../../vendor/agentic-web/runtime/engine.js";

it("a coalition without lookup_part never offers it to the model", async () => {
  const offered: string[][] = [];
  setUpstreamFetch(async (_u: any, init?: any) => {
    offered.push(JSON.parse(init.body).tools.map((t: any) => t.function.name));
    const c = { model: "s", choices: [{ index: 0, delta: { content: "no" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(c)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  });
  installBrowserShim();
  const net = JSON.parse(readFileSync(new URL("../../../apps/web/public/fabric_bench.network.json", import.meta.url), "utf8"));
  const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
  const setup = { id: "s", baseUrl: "https://router.test/v1", model: "s", key: "k" };
  await runExam(setup, exam, 1, {}, { name: "fabric_bench", url: `${ORIGIN}/fabric_bench.network.json`, document: withoutTools(net, ["website_lookup_part"]) });
  expect(offered[0].some((n) => n.includes("lookup_part"))).toBe(false);
  await runExam(setup, exam, 1, {});
  expect(offered.at(-1)!.some((n) => n.includes("lookup_part"))).toBe(true);
});

it("overlapping compiles keep their own documents and leave ordinary reads untouched", async () => {
  installBrowserShim();
  const originalFetch = globalThis.fetch;
  const name = "fabric_desk";
  const url = `${ORIGIN}/${name}.network.json`;
  const network = await (await fetch(url)).json();
  let notifyFirst!: () => void;
  const firstStarted = new Promise<void>((resolve) => { notifyFirst = resolve; });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  class SlowEngine extends Engine {
    async _compile(...args: Parameters<Engine["_compile"]>) {
      notifyFirst();
      await firstGate;
      return super._compile(...args);
    }
  }
  const first = new SlowEngine({ originUrl: ORIGIN });
  const second = new Engine({ originUrl: ORIGIN });
  const variant = (model_name: string) => ({ ...network, llm_config: { ...network.llm_config, model_name } });
  const firstRun = loadPinnedTop(first, { name, url, document: variant("first-model") });
  try {
    await firstStarted;
    await loadPinnedTop(second, { name, url, document: variant("second-model") });
    expect(second.top.network.name).toBe(name);
    expect(second.top.network.config.llm_config.model_name).toBe("second-model");
    expect(await (await fetch(url)).json()).toEqual(network);
  } finally {
    releaseFirst();
    await firstRun;
  }
  expect(first.top.network.name).toBe(name);
  expect(first.top.network.config.llm_config.model_name).toBe("first-model");
  expect(globalThis.fetch).toBe(originalFetch);
});
