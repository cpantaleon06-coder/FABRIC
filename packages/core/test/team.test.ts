import { describe, expect, it } from "vitest";
import { agentsOf, shapley, withAgentModel, withNetwork, withoutTools } from "../src/index.ts";

describe("shapley", () => {
  it("gives each player its own value in an additive game", async () => {
    const w: Record<string, number> = { a: 1, b: 2, c: 3 };
    expect(await shapley(["a", "b", "c"], (s) => s.reduce((n, p) => n + w[p], 0))).toEqual({ a: 1, b: 2, c: 3 });
  });
  it("splits a joint win evenly and gives a useless player nothing", async () => {
    const r = await shapley(["math", "lookup", "noise"], (s) => (s.includes("math") && s.includes("lookup") ? 4 : 0));
    expect(r).toEqual({ math: 2, lookup: 2, noise: 0 });
  });
  it("measures each coalition once", async () => {
    let calls = 0;
    await shapley(["a", "b", "c"], () => ++calls && 1);
    expect(calls).toBe(8);
  });
});

const net = { max_steps: 6, tools: [{ name: "lead", instructions: "x", tools: ["math", "website_a"] }, { name: "math", instructions: "y", tools: ["website_calc"] }, { name: "website_a", toolbox: "website_a" }] };

describe("network edits", () => {
  it("remove tools without touching the original", () => {
    expect(withoutTools(net, ["math"]).tools[0].tools).toEqual(["website_a"]);
    expect(net.tools[0].tools).toEqual(["math", "website_a"]);
  });
  it("substitute one agent's model, and refuse an unknown agent", () => {
    expect(withAgentModel(net, "math", "m2").tools[1].llm_config).toEqual({ model_name: "m2" });
    expect(() => withAgentModel(net, "ghost", "m2")).toThrow();
    expect(agentsOf(net)).toEqual(["lead", "math"]);
  });
  it("serve a network in place of its file only during the run", async () => {
    const url = "https://site.test/n.network.json";
    const got = await withNetwork(url, { hello: 1 }, async () => (await fetch("https://site.test/./n.network.json")).json());
    expect(got).toEqual({ hello: 1 });
    await expect(fetch(url)).rejects.toThrow();
  });
});
