import { afterEach, beforeEach, expect, it, vi } from "vitest";
// @ts-ignore: plain JavaScript module without types
import service from "../../../apps/web/model-service.js";

const SITE = "https://main.test";
const MODEL = "@cf/openai/gpt-oss-20b";
const ask = { model: MODEL, messages: [{ role: "user", content: "hi" }] };
let store: Map<string, string>;
let runs: { model: string; input: any }[];
const env = (reply: () => unknown = () => ({ choices: [] })) => ({ AI: { run: async (model: string, input: any) => { runs.push({ model, input }); return reply(); } }, ASSETS: { fetch: async () => new Response("a page") } });
const post = (body: unknown, headers: Record<string, string> = {}, e: any = env()): Promise<Response> =>
  service.fetch(new Request(`${SITE}/api/v1/chat/completions`, { method: "POST", headers: { "CF-Connecting-IP": "192.0.2.1", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), e);

beforeEach(() => {
  [store, runs] = [new Map(), []];
  vi.stubGlobal("caches", { default: { match: async (k: string) => (store.has(k) ? new Response(store.get(k)) : undefined), put: async (k: string, r: Response) => void store.set(k, await r.text()) } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("sets its own token limit, drops other options, and gives null content as text", async () => {
  const messages = [{ role: "assistant", content: null, tool_calls: [{ id: "c1" }] }];
  expect((await post({ ...ask, messages, max_tokens: 99999, n: 8 }, { Authorization: "Bearer sk-visitor" })).status).toBe(200);
  expect(runs).toEqual([{ model: MODEL, input: { messages: [{ role: "assistant", content: "", tool_calls: [{ id: "c1" }] }], stream: false, max_tokens: 2048 } }]);
});

it("refuses other sites, other models, long requests and bad JSON without calling the model", async () => {
  const status = async (r: Promise<Response>) => (await r).status;
  expect(await status(post(ask, { Origin: "https://other.test" }))).toBe(403);
  expect(await status(post({ ...ask, model: "@cf/other/large" }))).toBe(400);
  expect(await status(post({ ...ask, messages: [{ role: "user", content: "x".repeat(70_000) }] }))).toBe(413);
  for (const bad of ["not json", "null", "{}", '{"messages":[null]}']) expect(await status(post(bad))).toBe(400);
  expect(await status(service.fetch(new Request(`${SITE}/api/v1/chat/completions`), env()))).toBe(405);
  expect(await status(service.fetch(new Request(`${SITE}/api/calls/x`), env()))).toBe(404);
  expect(runs).toEqual([]);
});

it("stops one visitor at the daily limit, says so in plain text, and still serves another", async () => {
  for (let i = 0; i < 100; i++) expect((await post(ask, { Origin: SITE })).status).toBe(200);
  const over = await post(ask);
  expect([over.status, over.headers.get("Content-Type")]).toEqual([429, "text/plain; charset=utf-8"]);
  expect(await over.text()).toContain("add your own key");
  expect((await post(ask, { "CF-Connecting-IP": "192.0.2.2" })).status).toBe(200);
  expect(runs.length).toBe(101);
});

it("counts one IPv6 network as one visitor", async () => {
  await post(ask, { "CF-Connecting-IP": "2001:db8:1:2:aaaa::1" });
  await post(ask, { "CF-Connecting-IP": "2001:db8:1:2:bbbb::9" });
  expect([...store.values()]).toEqual(["2"]);
});

it("tells the used-up allowance from a busy model, and does not repeat the provider's words", async () => {
  const failing = (m: string) => env(() => { throw new Error(m); });
  const used = await post(ask, {}, failing("3036: You have used up your daily free allocation of 10,000 neurons. account 123"));
  expect([used.status, await used.text()]).toEqual([429, expect.stringMatching(/allowance for today is used up(?!.*account 123)/)]);
  const busy = await post(ask, {}, failing("3040: Capacity temporarily exceeded"));
  expect([busy.status, await busy.text()]).toEqual([503, expect.stringContaining("Try again")]);
  expect((await post(ask, {}, {})).status).toBe(503); // published without its model binding
});

it("leaves every other path to the site's files", async () => {
  expect(await (await service.fetch(new Request(`${SITE}/`), env())).text()).toBe("a page");
});
