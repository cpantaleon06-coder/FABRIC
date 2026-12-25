// A child team served in place of the site's network: the child lead is the front agent and
// can reach both parents' leads.
import { combineTeams, EXAMS, renameAgent, withNetwork, withoutTools } from "@fabric/core";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { installBrowserShim, ORIGIN, runExam, setUpstreamFetch } from "../src/harness.ts";

it("the child lead runs first and is offered both parent teams", async () => {
  installBrowserShim();
  const offered: string[][] = [];
  setUpstreamFetch(async (_u: any, init?: any) => {
    offered.push(JSON.parse(init.body).tools.map((t: any) => t.function.name));
    const c = { model: "s", choices: [{ index: 0, delta: { content: "no" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(c)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  });
  const pub = new URL("../../apps/web/public/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("agent-manifest.json", pub), "utf8"));
  const net = JSON.parse(readFileSync(new URL("fabric_bench.network.json", pub), "utf8"));
  const p = { network: renameAgent(withoutTools(net, ["fabric_math"]), "fabric_lead", "p_lead"), front: "p_lead" };
  const q = { network: renameAgent(withoutTools(net, ["website_lookup_part"]), "fabric_lead", "q_lead"), front: "q_lead" };
  const child = await combineTeams(p, q, { name: "child_lead", instructions: "x" });
  const m = { ...manifest, actions: { ...manifest.actions, module: undefined }, networks: [{ ...manifest.networks[0], front_man: "child_lead" }] };
  const setup = { id: "s", baseUrl: "https://router.test/v1", model: "s", key: "k" };
  const rec = await withNetwork(`${ORIGIN}/agent-manifest.json`, m, () => withNetwork(`${ORIGIN}/fabric_bench.network.json`, child, () => runExam(setup, EXAMS[0], 1, {})));
  expect(offered[0].sort()).toEqual(expect.arrayContaining([expect.stringContaining("p_lead"), expect.stringContaining("q_lead")]));
  expect(offered[0].some((n) => n.includes("lookup_part"))).toBe(false);
});
