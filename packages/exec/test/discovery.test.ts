import { describe, expect, it } from "vitest";
import { browserRuntime, DeclinedError, hostOrRaw, inspectArtifact, OriginGate, parseSiteList, probeSite, probeSites, siteBase } from "../src/index.ts";
import { SITE, siteFetch } from "./helpers.ts";

const LIST = `# Agentic Websites

| URL | Name | Description | DevPost Team | Agent URL |
|---|---|---|---|---|
|https://a.example/|Alpha| Does a thing.| - | [Link](https://a.example/alpha.network.json) |
|https://b.example/x/agents/|Beta| Two parts | one more.| \`@beta\` | [Link](https://b.example/x/agents/beta) |
| not a url | Gamma | skipped | - | - |
`;

describe("discovery", () => {
  it("reads the official site list", () => {
    expect(parseSiteList(LIST)).toEqual([
      { url: "https://a.example/", name: "Alpha", description: "Does a thing.", team: "", agent_url: "https://a.example/alpha.network.json" },
      { url: "https://b.example/x/agents/", name: "Beta", description: "Two parts | one more.", team: "@beta", agent_url: "https://b.example/x/agents/beta" },
    ]);
  });

  it("finds the manifest at the site base of a listed page", () => {
    expect(siteBase("https://kasirku.example/toko/rumah-arny")).toBe("https://kasirku.example/toko/rumah-arny/");
    expect(siteBase("https://x.example/app/index.html?a=1")).toBe("https://x.example/app/");
    expect(siteBase("https://x.example/a/b?q=1")).toBe("https://x.example/a/b/");
  });

  it("asks once per origin, never for the page's own origin, and sends no cookies", async () => {
    const asked: string[] = [];
    const seen: RequestInit[] = [];
    const gate = new OriginGate((o) => (asked.push(o), o !== "https://no.example"), (async (_u: any, init: RequestInit) => (seen.push(init), new Response("{}"))) as any, "https://home.example");
    await Promise.all([gate.fetch("https://yes.example/a"), gate.fetch("https://yes.example/b"), gate.fetch("https://home.example/c")]);
    await expect(gate.fetch("https://no.example/a")).rejects.toBeInstanceOf(DeclinedError);
    await expect(gate.fetch("https://no.example/b")).rejects.toBeInstanceOf(DeclinedError);
    expect(asked).toEqual(["https://yes.example", "https://no.example"]);
    expect(seen.every((i) => i.credentials === "omit" && i.referrerPolicy === "no-referrer")).toBe(true);
    expect(await gate.decided()).toEqual([{ origin: "https://yes.example", allowed: true }, { origin: "https://no.example", allowed: false }]);
  });

  it("refuses automatic redirects even when the caller requests them", async () => {
    const gate = new OriginGate(() => true, async (_url, init) => {
      expect(init?.redirect).toBe("error");
      return new Response("{}");
    });
    await gate.fetch("https://allowed.example/agent-manifest.json", { redirect: "follow" });
  });

  it("checks the published version and prompt even when the digest matches", async () => {
    const facts = await (await siteFetch()(SITE + "agent-facts.json")).json();
    facts.fabric.exams[0].prompt = "Different instructions";
    facts.fabric.exams[1].version = 1;
    const p = await probeSite(SITE, siteFetch({ "agent-facts.json": JSON.stringify(facts) }));
    expect(p.passport.exams.slice(0, 2).map(e => e.grading)).toEqual(["another version", "another version"]);
  });

  it("reports a site's networks, partners, passport and the exams Fabric can grade", async () => {
    const p = await probeSite(SITE, siteFetch());
    expect(p.manifest).toMatchObject({ status: "read", actions_readable: true });
    expect(p.networks[0]).toMatchObject({ name: "fabric_bench", front_man: "fabric_lead", valid: true, partners: ["http://localhost:4174/ostrava_belts"] });
    expect(p.passport.status).toBe("valid");
    expect(p.passport.exams.map((e) => e.grading)).toEqual(Array(5).fill("same as Fabric"));
    expect(p.passport.scores.length).toBe(5);
    expect(p.passport.exams.find((e) => e.id === "E2-lookup")).toMatchObject({ version: 2, grading: "same as Fabric" });
    expect(p.passport.scores.find((s) => s.task === "E2-lookup")).toMatchObject({ passed: 3, failed: 0, cannot_check: 0 });
  });

  it("tells apart a missing passport, another exam version and a declined origin", async () => {
    const facts = JSON.parse(await (await siteFetch()(SITE + "agent-facts.json")).text());
    facts.fabric.exams[0].digest = "sha256:other";
    facts.fabric.exams.push({ id: "X1-theirs", version: 1, title: "Theirs", digest: "sha256:x" });
    const p = await probeSite(SITE, siteFetch({ "agent-facts.json": JSON.stringify(facts) }));
    expect(p.passport.exams.map((e) => e.grading).slice(0, 1).concat(p.passport.exams.at(-1)!.grading)).toEqual(["another version", "unknown to Fabric"]);
    const none = await probeSite(SITE, siteFetch({}, [], ["agent-facts.json"]));
    expect(none.passport.status).toBe("none");
    const gate = new OriginGate(() => false, siteFetch());
    const [declined] = await probeSites([SITE], gate.fetch);
    expect(declined.manifest.status).toBe("declined");
    expect(declined.passport.status).toBe("declined");
  });

  it("inspects a site whose actions module is not readable, and refuses to run it", async () => {
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch({}, [], ["site-actions.js"]));
    expect(i.actions.module_error).toMatch(/HTTP 404/);
    const rt = browserRuntime({ version: "t", origin: SITE, createEngine: async () => ({}) });
    expect(rt.validate(i, "fabric_bench").errors.join()).toMatch(/actions module could not be read/);
  });

  it("judges a network by the official runtime's own parser and validator (HOCON, MCP objects, link slots)", async () => {
    const manifest = JSON.stringify({ networks: [{ name: "n", front_man: "lead", hocon: "./n.hocon" }, { name: "bad", front_man: "lead", hocon: "./bad.hocon" }] });
    const hocon = `# a comment
{
  tools: [
    { name: lead, instructions: "Answer.", tools: [peer, { url: "https://tools.example/mcp", tools: [read] }] }
  ]
  link_slots { peer {} }
}`;
    const bad = `{ tools: [ { name: lead, instructions: "x", tools: [ghost] } ] }`;
    const i = await inspectArtifact(SITE + "agent-manifest.json", siteFetch({ "agent-manifest.json": manifest, "n.hocon": hocon, "bad.hocon": bad }));
    expect(i.networks[0].validation).toEqual({ ok: true, errors: [], warnings: [] });
    expect(i.networks[0].dependencies.mcp).toEqual(["https://tools.example/mcp"]);
    expect(i.networks[1].validation.errors.join()).toMatch(/references missing tool 'ghost'/);
  });

  it("reports malformed manifests and networks instead of failing, and keeps the valid networks", async () => {
    const entry = (name: string) => ({ name, hocon: `./${name}.json`, front_man: "lead" });
    const good = JSON.stringify({ llm_config: { model_name: "m" }, tools: [{ name: "lead", function: { description: "Answers." }, instructions: "Answer.", tools: [] }] });
    for (const m of ["null", "[]", '"x"', '{"networks":"x"}', '{"networks":[1]}']) {
      const p = await probeSite(SITE, siteFetch({ "agent-manifest.json": m }));
      expect([m, p.manifest.status]).toEqual([m, "read"]);
      expect(p.manifest.reason).toMatch(/must be/);
      expect(p.networks).toEqual([]);
    }
    const notJson = await probeSite(SITE, siteFetch({ "agent-manifest.json": "{" }));
    expect([notJson.manifest.status, notJson.manifest.reason]).toEqual(["unreadable", expect.stringContaining("is not JSON")]);
    const files = { "agent-manifest.json": JSON.stringify({ networks: [entry("broken"), entry("nulls"), entry("ok")] }), "broken.json": "{ tools: 5 }", "nulls.json": '{"tools":[null]}', "ok.json": good };
    const p = await probeSite(SITE, siteFetch(files));
    expect(p.networks.map((n) => [n.name, n.valid])).toEqual([["broken", false], ["nulls", false], ["ok", true]]);
    expect(p.networks[0].problems.join()).toMatch(/cannot read this network|front agent/);
  });

  it("skips passport entries that are not objects, and shows a reference that is not a URL as written", async () => {
    const files = { "agent-facts.json": JSON.stringify({ fabric: { scores: [null, 3, { model: "m", task: "E1-math", passed: 1 }], exams: [null, "x"] } }) };
    const p = await probeSite(SITE, siteFetch(files));
    expect(p.passport.scores).toEqual([{ model: "m", task: "E1-math", passed: 1, failed: 0, cannot_check: 0 }]);
    expect(p.passport.exams).toEqual([]);
    expect([hostOrRaw("http://localhost:4174/ostrava_belts"), hostOrRaw("https://"), hostOrRaw(undefined)]).toEqual(["localhost:4174", "https://", "undefined"]);
  });
});
