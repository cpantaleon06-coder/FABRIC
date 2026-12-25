// Credit and repair for a team of agents (one network).
//   shapley: each player's average marginal gain over every order of joining. Exact, so
//     only for a few players (2^n coalitions, each measured by real exam runs).
//   withoutTools / withAgentModel: the network a coalition or a repair runs.
//   withNetwork: run fn while the network file at url is served as `network`.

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

// shortcut: patches globalThis.fetch, so runs must not overlap; fine for one run at a time.
export async function withNetwork<T>(url: string, network: unknown, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const target = new URL(url).href;
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    if (new URL(u, target).href === target) return new Response(JSON.stringify(network), { status: 200, headers: { "Content-Type": "application/json" } });
    return real(input, init);
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}
