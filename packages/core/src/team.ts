import { networkDigest } from "./index.ts"; // used only inside functions, so the import cycle is safe

// Credit and repair for a team of agents (one network).
//   shapley: each player's average marginal gain over every order of joining. Exact, so
//     only for a few players (2^n coalitions, each measured by real exam runs).
//   withoutTools / withAgentModel: the network a coalition or a repair runs.
//   withNetwork: run fn while the network file at url is served as `network`.
//   networkFirst: a manifest with one network first, the one the official runtime runs.

export async function shapley(players: string[], value: (coalition: string[]) => Promise<number> | number): Promise<Record<string, number>> {
  const n = players.length;
  const memo = new Map<number, number>();
  const v = async (mask: number) => {
    if (!memo.has(mask)) memo.set(mask, await value(players.filter((_, i) => mask & (1 << i))));
    return memo.get(mask)!;
  };
  const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));
  const out: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    let phi = 0;
    for (let mask = 0; mask < 1 << n; mask++) {
      if (mask & (1 << i)) continue;
      const size = players.filter((_, j) => mask & (1 << j)).length;
      phi += ((fact(size) * fact(n - size - 1)) / fact(n)) * ((await v(mask | (1 << i))) - (await v(mask)));
    }
    out[players[i]] = phi;
  }
  return out;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// Remove tools (agents, site actions, partners) from every agent's tool list.
export function withoutTools(network: any, removed: string[]): any {
  const out = clone(network);
  for (const t of out.tools ?? []) if (Array.isArray(t.tools)) t.tools = t.tools.filter((x: string) => !removed.includes(x));
  return out;
}

// Substitute one agent's model, the repair a visitor approves.
export function withAgentModel(network: any, agent: string, model: string): any {
  const out = clone(network);
  const spec = (out.tools ?? []).find((t: any) => t.name === agent);
  if (!spec) throw new Error(`no agent ${agent} in the network`);
  spec.llm_config = { ...(spec.llm_config ?? {}), model_name: model };
  return out;
}

// The agents that have instructions, which a repair can substitute.
export const agentsOf = (network: any): string[] => (network?.tools ?? []).filter((t: any) => t.instructions).map((t: any) => t.name);

// One patch of globalThis.fetch serves every active override, and the real fetch comes back when the
// last one ends, in whatever order runs end: a turn that timed out may still be running when the next
// one starts. While two runs serve the same URL, the later one's document wins.
const overrides: { target: string; network: unknown }[] = [];
let realFetch: typeof fetch | null = null;
const served = (async (input: any, init?: any) => {
  const u = typeof input === "string" || input instanceof URL ? String(input) : input.url;
  const hit = [...overrides].reverse().find((o) => new URL(u, o.target).href === o.target);
  if (hit) return new Response(JSON.stringify(hit.network), { status: 200, headers: { "Content-Type": "application/json" } });
  return realFetch!(input, init);
}) as typeof fetch;

export async function withNetwork<T>(url: string, network: unknown, fn: () => Promise<T>): Promise<T> {
  const entry = { target: new URL(url).href, network };
  if (!overrides.length) { realFetch = globalThis.fetch; globalThis.fetch = served; }
  overrides.push(entry);
  try {
    return await fn();
  } finally {
    overrides.splice(overrides.indexOf(entry), 1);
    if (!overrides.length) { globalThis.fetch = realFetch!; realFetch = null; }
  }
}

// The official runtime always runs the first network its manifest names, so a run of another one is
// served (withNetwork) a manifest that names it first.
export const networkFirst = (manifest: any, name: string): any => ({
  ...manifest,
  networks: [...manifest.networks.filter((n: any) => n.name === name), ...manifest.networks.filter((n: any) => n.name !== name)],
});

// Rename an agent and every reference to it.
export function renameAgent(network: any, from: string, to: string): any {
  const out = clone(network);
  for (const t of out.tools ?? []) {
    if (t.name === from) t.name = to;
    if (Array.isArray(t.tools)) t.tools = t.tools.map((x: string) => (x === from ? to : x));
  }
  return out;
}

export type Team = { network: any; front: string };

// A child team: a new lead that can call both parents' front agents. Agents and tools both
// parents have must be identical, or the merge is refused. The parents' network digests are
// written into the child, so a capsule's network_digest seals its family tree.
export async function combineTeams(a: Team, b: Team, lead: { name: string; instructions: string }): Promise<any> {
  if (a.front === b.front) throw new Error(`both teams' front agents are named ${a.front}: rename one first`);
  const tools = clone(a.network.tools ?? []);
  for (const t of b.network.tools ?? []) {
    const same = tools.find((x: any) => x.name === t.name);
    if (!same) tools.push(clone(t));
    else if (JSON.stringify(same) !== JSON.stringify(t)) throw new Error(`both teams define ${t.name} differently`);
  }
  if (tools.some((t: any) => t.name === lead.name)) throw new Error(`a team already has an agent named ${lead.name}`);
  // Network settings (llm_config, max_steps...) apply to every agent, so both parents must agree on them.
  // Link tables are merged, so each parent keeps its own partners.
  const MAPS = ["links", "link_labels"];
  const merged: Record<string, any> = {};
  for (const k of new Set([...Object.keys(a.network), ...Object.keys(b.network)])) {
    if (["tools", "metadata", "fabric_parents"].includes(k)) continue;
    const [x, y] = [a.network[k], b.network[k]];
    if (MAPS.includes(k)) {
      merged[k] = clone({ ...(x ?? {}) });
      for (const [slot, v] of Object.entries(y ?? {})) {
        if (slot in merged[k] && JSON.stringify(merged[k][slot]) !== JSON.stringify(v)) throw new Error(`both teams define ${k} ${slot} differently`);
        merged[k][slot] = clone(v);
      }
    } else if (JSON.stringify(x) !== JSON.stringify(y)) throw new Error(`the teams set ${k} differently, and it applies to every agent`);
  }
  const front = tools.find((t: any) => t.name === a.front);
  return {
    ...clone(a.network),
    ...merged,
    tools: [{ name: lead.name, function: clone(front?.function ?? { description: "Answers the visitor's request." }), instructions: lead.instructions, tools: [a.front, b.front] }, ...tools],
    fabric_parents: [await networkDigest(a.network), await networkDigest(b.network)],
  };
}

// The gate a child team must pass: every exam PASS. Anything else names what is missing.
// An exam passes with at least one PASS and no FAIL; with neither, it could not be checked.
export function childGate(results: { exam: string; verdict: string }[], exams: string[]): { verdict: "PASS" | "FAIL" | "CANNOT CHECK"; accepted: boolean; failed: string[]; unchecked: string[] } {
  const runs = (id: string) => results.filter((r) => r.exam === id).map((r) => r.verdict);
  const failed = exams.filter((id) => runs(id).includes("FAIL"));
  const unchecked = exams.filter((id) => !failed.includes(id) && !runs(id).includes("PASS"));
  const verdict = failed.length ? "FAIL" : unchecked.length ? "CANNOT CHECK" : "PASS";
  return { verdict, accepted: verdict === "PASS", failed, unchecked };
}
