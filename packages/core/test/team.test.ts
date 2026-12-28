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
    const before = globalThis.fetch;
    const got = await withNetwork(url, { hello: 1 }, async () => (await fetch("https://site.test/./n.network.json")).json());
    expect(got).toEqual({ hello: 1 });
    expect(globalThis.fetch).toBe(before); // restored after the run, checked without a network request
  });
  it("restore the real fetch when overlapping runs end out of order, and never leave a stale document", async () => {
    const url = "https://site.test/n.network.json";
    const before = globalThis.fetch;
    const read = async () => (await fetch(url)).json();
    let endFirst!: () => void;
    const first = withNetwork(url, { v: 1 }, () => new Promise<void>((ok) => (endFirst = ok))); // a turn that timed out, still running
    let seenBySecond: unknown;
    await withNetwork(url, { v: 2 }, async () => {
      seenBySecond = await read();
      endFirst();
      await first; // the first run ends while the second is still running
      expect(await read()).toEqual({ v: 2 }); // the second run still gets its own pinned document
    });
    expect(seenBySecond).toEqual({ v: 2 });
    expect(globalThis.fetch).toBe(before);
  });
});

import { childGate, combineTeams, renameAgent } from "../src/index.ts";

describe("child teams", () => {
  const a = { network: renameAgent(withoutTools(net, ["website_a"]), "lead", "a_lead"), front: "a_lead" };
  const b = { network: renameAgent(withoutTools(net, ["math"]), "lead", "b_lead"), front: "b_lead" };
  it("give a new lead both parents' fronts and record the parents", async () => {
    const child = await combineTeams(a, b, { name: "lead", instructions: "split the work" });
    expect(child.tools[0]).toMatchObject({ name: "lead", tools: ["a_lead", "b_lead"] });
    expect(child.tools.map((t: any) => t.name).sort()).toEqual(["a_lead", "b_lead", "lead", "math", "website_a"]);
    expect(child.fabric_parents).toHaveLength(2);
    expect(child.max_steps).toBe(6);
  });
  it("keep both parents' link tables, and refuse settings that would change the other team's agents", async () => {
    const withLinks = (team: typeof a, labels: Record<string, string>) => ({ ...team, network: { ...team.network, link_labels: labels } });
    const child = await combineTeams(withLinks(a, { "https://p.test/x": "P" }), withLinks(b, { "https://q.test/y": "Q" }), { name: "lead", instructions: "" });
    expect(child.link_labels).toEqual({ "https://p.test/x": "P", "https://q.test/y": "Q" });
    await expect(combineTeams(withLinks(a, { "https://p.test/x": "P" }), withLinks(b, { "https://p.test/x": "Other" }), { name: "lead", instructions: "" })).rejects.toThrow(/link_labels https:\/\/p.test\/x differently/);
    const slow = { ...b, network: { ...b.network, max_steps: 2 } };
    await expect(combineTeams(a, slow, { name: "lead", instructions: "" })).rejects.toThrow(/max_steps differently/);
  });
  it("refuse conflicting agents and clashing names", async () => {
    const odd = { network: { tools: [{ name: "math", instructions: "other" }, { name: "c", instructions: "x", tools: ["math"] }] }, front: "c" };
    await expect(combineTeams(a, odd, { name: "lead", instructions: "" })).rejects.toThrow(/math differently/);
    await expect(combineTeams(a, a, { name: "lead", instructions: "" })).rejects.toThrow(/front agents/);
    await expect(combineTeams(a, b, { name: "math", instructions: "" })).rejects.toThrow(/already has/);
  });
  it("accept a child only when it passes every exam, and never call an unchecked exam failed", () => {
    expect(childGate([{ exam: "E1", verdict: "PASS" }, { exam: "E2", verdict: "FAIL" }], ["E1", "E2"])).toEqual({ verdict: "FAIL", accepted: false, failed: ["E2"], unchecked: [] });
    expect(childGate([{ exam: "E1", verdict: "PASS" }], ["E1"]).verdict).toBe("PASS");
    expect(childGate([{ exam: "E1", verdict: "PASS" }, { exam: "E2", verdict: "CANNOT CHECK" }], ["E1", "E2"])).toEqual({ verdict: "CANNOT CHECK", accepted: false, failed: [], unchecked: ["E2"] });
    expect(childGate([{ exam: "E1", verdict: "PASS" }, { exam: "E1", verdict: "FAIL" }], ["E1"]).verdict).toBe("FAIL");
  });
});
