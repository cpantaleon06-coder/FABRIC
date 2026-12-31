// The hosted main site's model service: the site pays for the model with its Cloudflare Workers AI
// allowance, so a visitor needs no key. scripts/site/host-sites.mjs publishes it as the _worker.js of
// Cloudflare Pages; it runs only for /api/ and it is not part of a local copy of the site.
// It holds no key (env.AI is a binding), and it never reads an Authorization header.
const MODELS = ["@cf/openai/gpt-oss-20b", "@cf/openai/gpt-oss-120b"]; // the hosted network's model, and one to repair with
const CALLS_PER_DAY = 100; // for one visitor; an exam takes about 3
const MAX_BODY = 32_000; // bytes; the exams send at most about 4,400
const MAX_TOKENS = 2048;

const OWN_KEY = "To keep going, add your own key in AI model settings.";
// The chat shows a text/plain refusal to the visitor as it is written here.
const refuse = (status, text) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

function ipv6Prefix(ip) {
  const [left,right] = ip.split("::");
  const fields = left ? left.split(":") : [];
  if (right !== undefined) {
    const tail = right ? right.split(":") : [];
    fields.push(...Array(8-fields.length-tail.length).fill("0"), ...tail);
  }
  return fields.slice(0,4).map(part => parseInt(part,16).toString(16)).join(":");
}

async function limitedText(body) {
  if (!body) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let size = 0, text = "";
  while (true) {
    const {done,value} = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY) {
      void reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value,{stream:true});
  }
}

// Counts this call and says whether the visitor still has calls left today (UTC).
// shortcut: the count is per data center and calls at the same instant can share one, so it stops
// casual overuse, not an attack; use a D1 or Durable Object counter if someone drains the allowance.
async function takeCall(request, url, env) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const visitor = ip.includes(":") ? ipv6Prefix(ip) : ip;
  if (env.QUOTA || env.QUOTA_SECRET || env.REQUIRE_QUOTA === "1") {
    if (!env.QUOTA || !env.QUOTA_SECRET || ip === "unknown") throw new Error("Quota unavailable");
    const day = new Date().toISOString().slice(0,10);
    const bytes = new TextEncoder();
    const secret = await crypto.subtle.importKey("raw", bytes.encode(env.QUOTA_SECRET),
      {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
    const tag = await crypto.subtle.sign("HMAC", secret, bytes.encode(day + "/" + visitor));
    const id = btoa(String.fromCharCode(...new Uint8Array(tag)));
    const result = await env.QUOTA.prepare(
      "INSERT INTO fabric_quota(day,visitor,calls) VALUES(?,?,1) " +
      "ON CONFLICT(day,visitor) DO UPDATE SET calls=calls+1 WHERE calls < ?"
    ).bind(day,id,CALLS_PER_DAY).run();
    if (!result.success || ![0,1].includes(result.meta?.changes)) throw new Error("Quota unavailable");
    if (result.meta.changes && Math.random() < 0.01)
      await env.QUOTA.prepare("DELETE FROM fabric_quota WHERE day < ?").bind(day).run();
    return result.meta.changes === 1;
  }
  const key = new URL(`/api/calls/${new Date().toISOString().slice(0, 10)}/${encodeURIComponent(visitor)}`, url).href;
  const used = Number((await (await caches.default.match(key))?.text()) ?? 0);
  if (used >= CALLS_PER_DAY) return false;
  await caches.default.put(key, new Response(String(used + 1), { headers: { "Cache-Control": "max-age=86400" } }));
  return true;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (url.pathname !== "/api/v1/chat/completions") return refuse(404, "Not found.");
    if (request.method !== "POST") return refuse(405, "Use POST.");
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return refuse(403, "This model service answers only its own site.");
    if (Number(request.headers.get("Content-Length")) > MAX_BODY) return refuse(413, `This conversation is too long for the free model. ${OWN_KEY}`);
    if (request.headers.get("Sec-Fetch-Site") === "cross-site") return refuse(403, "Cross-site request refused.");
    let text;
    try { text = await limitedText(request.body); }
    catch { return refuse(400, "Invalid body."); }
    if (text === null) return refuse(413, `This conversation is too long for the free model. ${OWN_KEY}`);

    let body, messages;
    try {
      body = JSON.parse(text);
      // The runtime sends null content when an agent only calls tools, and gpt-oss refuses null.
      messages = body.messages.map((m) => ({ ...m, content: m.content ?? "" }));
    } catch {
      return refuse(400, "The request is not a chat completion.");
    }
    if (!MODELS.includes(body.model)) return refuse(400, `This site pays only for ${MODELS.join(" and ")}. For another model, add your own key in AI model settings.`);
    let allowed;
    try { allowed = await takeCall(request, url, env); }
    catch { return refuse(503, "Quota unavailable. Try again later."); }
    if (!allowed) return refuse(429, `The free model is unavailable to you until 00:00 UTC: you used today's ${CALLS_PER_DAY} calls. ${OWN_KEY}`);

    const stream = body.stream === true;
    try {
      const reply = await env.AI.run(body.model, {
        messages, stream, max_tokens: MAX_TOKENS,
        ...(stream ? { stream_options: { include_usage: true } } : {}),
        ...(body.tools ? { tools: body.tools, tool_choice: body.tool_choice ?? "auto" } : {}),
      });
      return stream ? new Response(reply, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } }) : Response.json(reply, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Workers AI request failed");
      // Error 3036: https://developers.cloudflare.com/workers-ai/platform/errors/
      if (/3036|daily free allocation/i.test(String(error?.message))) return refuse(429, `The free model is unavailable until 00:00 UTC: this site's allowance for today is used up. ${OWN_KEY}`);
      return refuse(503, `The free model is unavailable or busy right now. Try again in a minute. ${OWN_KEY}`);
    }
  },
};
