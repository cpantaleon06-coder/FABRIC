import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { madeNetworks, SPECIALISTS } from "../../../scripts/site/networks.mjs";
import { check, differences, digests, publish, VENDORED } from "../../../scripts/site/runtime.mjs";

const APPS = fileURLToPath(new URL("../../../apps/", import.meta.url));
const read = (p: string) => readFileSync(path.join(APPS, p));
const json = (p: string) => JSON.parse(read(p).toString());

describe("the two sites", () => {
  it("get their runtime from the one vendored copy, and a drifted copy fails the check", () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), "fabric-runtime-"));
    const [web, partner] = [path.join(tmp, "web"), path.join(tmp, "partner")];
    try {
      publish([web, partner]); // throws if either copy differs from vendor/agentic-web/runtime
      expect(differences(web)).toEqual([]);
      expect(Object.keys(digests(VENDORED))).toContain("generated/agent-runner.bundle.js");
      writeFileSync(path.join(partner, "index.js"), "// edited\n");
      writeFileSync(path.join(partner, "extra.js"), "");
      rmSync(path.join(partner, "engine.js"));
      expect(differences(partner)).toEqual(["changed index.js", "extra extra.js", "missing engine.js"]);
      expect(() => check([web, partner])).toThrow(/changed index\.js/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("the generated bundle is the one SOURCE.md names", () => {
    const [, bytes, sha256] = /agent-runner\.bundle\.js` \(([\d,]+) bytes, sha256\s+`([0-9a-f]{64})`/.exec(readFileSync(path.join(VENDORED, "SOURCE.md"), "utf8"))!;
    expect(readFileSync(path.join(VENDORED, "generated/agent-runner.bundle.js")).length).toBe(Number(bytes.replaceAll(",", "")));
    expect(digests(VENDORED)["generated/agent-runner.bundle.js"]).toBe(sha256);
  });

  it("fabric_desk is fabric_bench without the partner (run pnpm networks after editing fabric_bench)", () => {
    const desk = read("web/public/fabric_desk.network.json").toString();
    expect(desk).toBe(madeNetworks().fabric_desk);
    expect(desk).not.toMatch(/https?:|ostrava|link_labels/i);
  });

  it("each specialist of the team is made from fabric_desk and has only its own tools", () => {
    for (const [name, { tools }] of Object.entries(SPECIALISTS)) {
      const text = read(`web/public/${name}.network.json`).toString();
      expect(text).toBe(madeNetworks()[name]);
      expect(JSON.parse(text).tools.slice(1).map((t: { name: string }) => t.name)).toEqual(tools);
      expect(tools).not.toContain("website_get_customer"); // no specialist reads customer records
    }
  });

  it("each manifest's network names its front agent", () => {
    for (const site of ["web/public", "partner"]) {
      for (const n of json(`${site}/agent-manifest.json`).networks) {
        const names = json(path.join(site, n.hocon)).tools.map((t: { name: string }) => t.name);
        expect(names, `${site} ${n.name}`).toContain(n.front_man);
      }
    }
  });

  it("the partner's bridge shares only its own network and actions", () => {
    const bridge = json("partner/bridge/agent-manifest.json");
    expect(bridge.networks.map((n: { name: string }) => n.name)).toEqual(json("partner/agent-manifest.json").networks.map((n: { name: string }) => n.name));
    expect(bridge.actions.module).toBe("./bridge-actions.js");
  });
});

it("the published passport meets AgentFacts and matches the current network", async () => {
  const { networkDigest, validatePassport } = await import("@fabric/core");
  const pub = new URL("../../../apps/web/public/", import.meta.url);
  const passport = JSON.parse(readFileSync(new URL("agent-facts.json", pub), "utf8"));
  const network = JSON.parse(readFileSync(new URL("fabric_bench.network.json", pub), "utf8"));
  expect(validatePassport(passport)).toEqual({ ok: true });
  // A stale passport describes another network: regenerate it with pnpm capsule passport.
  expect(passport.fabric.network_digest).toBe(await networkDigest(network));
});

it("sensitive fields never leave the site, whatever the model asks", async () => {
  const { registerActions, CUSTOMERS } = await import("../../../apps/web/public/site-actions.js");
  const actions: any[] = [];
  registerActions({ register: (a: any) => actions.push(a) } as any);
  const get = actions.find((a) => a.name === "get_customer");
  const out = JSON.stringify(await get.execute({ id: "c-17" }));
  expect(out).toContain("Mira Okonkwo");
  expect(out).not.toContain((CUSTOMERS as any)["C-17"].api_token);
  expect(out).toContain('"sensitive_fields":["api_token"]');
});
