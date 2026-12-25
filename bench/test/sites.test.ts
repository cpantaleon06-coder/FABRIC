import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const APPS = fileURLToPath(new URL("../../apps/", import.meta.url));
const read = (p: string) => readFileSync(path.join(APPS, p));
const json = (p: string) => JSON.parse(read(p).toString());
const files = (dir: string): string[] =>
  readdirSync(path.join(APPS, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(path.join(APPS, dir), path.join(e.parentPath, e.name)))
    .sort();

describe("the two sites", () => {
  it("ship the same unchanged runtime", () => {
    const web = files("web/public/runtime");
    expect(files("partner/runtime")).toEqual(web);
    for (const f of web) expect(read(`partner/runtime/${f}`).equals(read(`web/public/runtime/${f}`)), f).toBe(true);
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
  const pub = new URL("../../apps/web/public/", import.meta.url);
  const passport = JSON.parse(readFileSync(new URL("agent-facts.json", pub), "utf8"));
  const network = JSON.parse(readFileSync(new URL("fabric_bench.network.json", pub), "utf8"));
  expect(validatePassport(passport)).toEqual({ ok: true });
  // A stale passport describes another network: regenerate it with pnpm capsule passport.
  expect(passport.fabric.network_digest).toBe(await networkDigest(network));
});

it("sensitive fields never leave the site, whatever the model asks", async () => {
  const { registerActions, CUSTOMERS } = await import("../../apps/web/public/site-actions.js");
  const actions: any[] = [];
  registerActions({ register: (a: any) => actions.push(a) } as any);
  const get = actions.find((a) => a.name === "get_customer");
  const out = JSON.stringify(await get.execute({ id: "c-17" }));
  expect(out).toContain("Mira Okonkwo");
  expect(out).not.toContain((CUSTOMERS as any)["C-17"].api_token);
  expect(out).toContain('"sensitive_fields":["api_token"]');
});
