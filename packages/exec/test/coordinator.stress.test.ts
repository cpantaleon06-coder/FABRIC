// Many teams at once, with agents that lie, fail, loop and hang, pages that close and sessions that
// resume. Whatever happens, the same guarantees hold. FABRIC_STRESS=<n> runs more than the default.
import { expect, it } from "vitest";
import { QUOTE } from "../../../apps/web/src/team-case.ts";
import { assessTeam, buildTeamReport, directRuntime, newTeam, runTeam, RuntimeRegistry, spentCalls, verifyReceipt, verifyTeamReport, type Receipt, type TeamSession } from "../src/index.ts";
import { SITE, siteFetch } from "./helpers.ts";

const TEAMS = Number(process.env.FABRIC_STRESS ?? 60);
const ROUTER = "https://router.test/v1";
const RIGHT: Record<string, any> = {
  finance: { unit_price_cents: 1873, total_cents: 22476 }, legal: { return_days: 30, opened_seal_returnable: false }, research: { unit_price_cents: 1873, supplier: "Halvorsen Tooling", stock: 41 },
};
// The same seed gives the same team, so a failure can be run again.
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const tool = (name: string, args: object) => ({ content: null, tool_calls: [{ id: "c", type: "function", function: { name, arguments: JSON.stringify(args) } }] });

async function oneTeam(seed: number) {
  const rnd = random(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const site = siteFetch();
  let calls = 0;
  let atCall: { n: number; act: () => void } | null = null; // what happens to the page after n more calls
  const f = (async (input: any, init?: any) => {
    if (!String(input?.url ?? input).startsWith(ROUTER)) return site(input, init);
    calls++;
    if (atCall && --atCall.n === 0) atCall.act();
    const body = JSON.parse(init.body);
    const task = QUOTE.tasks.find((t) => body.messages.some((m: any) => m.content === t.prompt))!.id;
    const read = task === "legal" ? tool("website_search_docs", { query: "returns" }) : tool("website_lookup_part", { sku: "FX-209" });
    const x = rnd();
    await new Promise((ok) => setTimeout(ok, rnd() * 4));
    init.signal?.throwIfAborted();
    if (x < 0.06) return new Response("busy", { status: 503 });
    if (x < 0.09) return new Promise((_, no) => init.signal.addEventListener("abort", () => no(new Error("aborted")))); // hangs until its timeout
    if (x < 0.12) return new Response("<html>not JSON");
    if (x < 0.15) throw new TypeError("network down");
    let message: any = body.messages.at(-1).role === "user" ? read : { content: JSON.stringify(RIGHT[task]) };
    if (x < 0.25) message = read; // asks for the same tool again
    else if (x < 0.28) message = tool("website_get_customer", { id: "C-17" }); // a tool it was not given
    else if (x < 0.4) { const lie = { ...RIGHT[task] }; const k = pick(Object.keys(lie)); lie[k] = typeof lie[k] === "number" ? lie[k] + 1 : typeof lie[k] === "boolean" ? !lie[k] : "Someone Else"; message = { content: JSON.stringify(lie) }; }
    else if (x < 0.43) message = { content: pick(["", "null", "[]", "{}", "no", '{"unit_price_cents":"1873"}', '{"__proto__":{"total_cents":22476}}']) };
    return Response.json({ choices: [{ message }] });
  }) as typeof fetch;
  const registry = new RuntimeRegistry();
  registry.register(directRuntime({ origin: SITE, fetch: f, modelFetch: f }));

  let disk: TeamSession = newTeam(QUOTE, 2 + Math.floor(rnd() * 40));
  const receipts = new Map<string, Receipt>();
  let spentBefore = 0;
  for (let visit = 0; visit < 6; visit++) {
    const s = structuredClone(disk); // a new page starts from what was saved
    const stop = new AbortController();
    let closed = false; // after this nothing more is saved, as when the page closes
    const fate = rnd();
    atCall = fate < 0.6 ? { n: 1 + Math.floor(rnd() * 8), act: () => { closed = fate < 0.3; stop.abort(); } } : null; // closes, is stopped, or runs on
    const person = rnd() < 0.2 ? { task: pick(QUOTE.tasks).id, network: pick([QUOTE.reviewer, ...QUOTE.tasks.map((t) => t.network)]) } : undefined;
    const held = new Map(receipts);
    await runTeam({
      plan: QUOTE, session: s, receipts: held, manifestUrl: SITE + "agent-manifest.json", registry, runtimeId: "fabric-direct", initiatingOrigin: SITE, credentials: { key: "sk-stress-key", router: ROUTER, model: "scripted" }, fetch: f, timeoutMs: 60, signal: stop.signal, assign: person,
      save: async (now) => { await Promise.resolve(); if (!closed) disk = now; },
      record: async (run, _t, _n, ended) => { if (!closed && ended && run.receipt) receipts.set(run.execution_id, run.receipt); return ended ? run.receipt : null; },
    }).catch((err) => { if (!stop.signal.aborted) throw err; }); // stopped while the site was being read
    const where = `team ${seed}, visit ${visit}`;
    expect(calls, where).toBeLessThanOrEqual(disk.budget);
    expect(spentCalls(disk), where).toBeLessThanOrEqual(disk.budget);
    expect(spentCalls(disk), where).toBeGreaterThanOrEqual(calls); // it never forgets a call
    expect(spentCalls(disk), where).toBeGreaterThanOrEqual(closed ? 0 : spentBefore);
    spentBefore = spentCalls(disk);
  }

  const a = assessTeam(QUOTE, disk, receipts);
  for (const r of receipts.values()) expect((await verifyReceipt(r)).problems).toEqual([]);
  if (a.status === "VERIFIED") for (const row of a.facts) { expect(row.status).toBe("CONFIRMED"); for (const x of row.said) expect(x.value).toBe(RIGHT[x.task][row.name]); }
  const text = JSON.stringify(await buildTeamReport(QUOTE, disk, receipts));
  expect((await verifyTeamReport(JSON.parse(text))).problems, `team ${seed}`).toEqual([]);
  expect(text).not.toMatch(/sk-stress-key|tok_live/);
  return a.status;
}

it(`${TEAMS} teams under faults keep to the budget, and call nothing verified that is wrong`, async () => {
  const lost: unknown[] = [];
  const onLost = (e: unknown) => lost.push(e);
  process.on("unhandledRejection", onLost);
  const ended: Record<string, number> = {};
  for (let i = 0; i < TEAMS; i += 30) for (const s of await Promise.all(Array.from({ length: Math.min(30, TEAMS - i) }, (_, j) => oneTeam(i + j)))) ended[s] = (ended[s] ?? 0) + 1;
  process.off("unhandledRejection", onLost);
  if (process.env.FABRIC_STRESS) console.log(ended);
  expect(lost).toEqual([]);
  expect(ended.VERIFIED).toBeGreaterThan(0);
  expect(Object.keys(ended).length).toBeGreaterThan(1); // the faults did stop some
}, 300_000);
