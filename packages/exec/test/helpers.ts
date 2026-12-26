import { readFileSync } from "node:fs";
export const PUBLIC = new URL("../../../apps/web/public/", import.meta.url);
export const SITE = "https://site.test/";
// Serve apps/web/public at https://site.test/, with optional replacements and missing paths.
export function siteFetch(over: Record<string, string> = {}, calls: string[] = [], missing: string[] = []): typeof fetch {
  return (async (input: any) => {
    const url = new URL(String(input?.url ?? input));
    calls.push(url.href);
    if (url.origin !== new URL(SITE).origin) return new Response("not found", { status: 404 });
    const path = url.pathname.slice(1);
    if (missing.includes(path)) return new Response("not found", { status: 404 });
    if (path in over) return new Response(over[path], { status: 200 });
    try { return new Response(readFileSync(new URL(path, PUBLIC)), { status: 200 }); } catch { return new Response("not found", { status: 404 }); }
  }) as typeof fetch;
}
export const readPublic = (p: string) => readFileSync(new URL(p, PUBLIC), "utf8");
