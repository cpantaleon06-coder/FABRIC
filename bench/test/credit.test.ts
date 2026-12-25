// The credit run's core step: a coalition's network, served in place of the file, reaches the runtime.
import { EXAMS, withNetwork, withoutTools } from "@fabric/core";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { installBrowserShim, ORIGIN, runExam, setUpstreamFetch } from "../src/harness.ts";

it("a coalition without lookup_part never offers it to the model", async () => {
  const offered: string[][] = [];
  setUpstreamFetch(async (_u: any, init?: any) => {
    offered.push(JSON.parse(init.body).tools.map((t: any) => t.function.name));
    const c = { model: "s", choices: [{ index: 0, delta: { content: "no" }, finish_reason: "stop" }] };
    return new Response(`data: ${JSON.stringify(c)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  });
  installBrowserShim();
  const net = JSON.parse(readFileSync(new URL("../../apps/web/public/fabric_bench.network.json", import.meta.url), "utf8"));
  const exam = EXAMS.find((e) => e.id === "E2-lookup")!;
  const setup = { id: "s", baseUrl: "https://router.test/v1", model: "s", key: "k" };
  await withNetwork(`${ORIGIN}/fabric_bench.network.json`, withoutTools(net, ["website_lookup_part"]), () => runExam(setup, exam, 1, {}));
  expect(offered[0].some((n) => n.includes("lookup_part"))).toBe(false);
  await runExam(setup, exam, 1, {});
  expect(offered.at(-1)!.some((n) => n.includes("lookup_part"))).toBe(true);
});
