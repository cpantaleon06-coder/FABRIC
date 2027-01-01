// The workspace this tab works in. Changing it reloads the page: the runtime's chat, its remembered
// approvals and the page's consent gate live in memory, and none may pass to another workspace.
import { openWorkspace, PERSONAL } from "./store.ts";

const ITEM = "fabric-workspace"; // an id, nothing else
const stores = [() => sessionStorage, () => localStorage]; // this tab's workspace, then the last one used
const remember = (id: string, where = stores) => { for (const s of where) try { s().setItem(ITEM, id); } catch { /* storage is off */ } };
function active(): string {
  for (const s of stores) try { const id = s().getItem(ITEM); if (id) return id; } catch { /* storage is off */ }
  return PERSONAL;
}

export const workspace = openWorkspace(active());
remember(workspace.id, stores.slice(0, 1)); // so a change in another tab does not move this one
export function switchWorkspace(id: string) { remember(id); location.reload(); }

// Where the model runs, in words. Keeping data here does not keep the model's requests here.
export function modelDestination(engine: any): string {
  if (!engine) return "not known until the assistant starts";
  if (engine.publisherFundedLLM) return `${["localhost", "127.0.0.1"].includes(location.hostname) ? "Fabric's free model service (fabric-kestrel.pages.dev)" : "this site's own service"}, which passes it to Cloudflare Workers AI`;
  if (!engine.byokKey || engine.byokKey === "demo") return "nowhere yet: no provider key is set in AI model settings";
  const url = String(engine.top?.llm?.baseUrl ?? "");
  if (!URL.canParse(url)) return "the provider in AI model settings";
  const { host, hostname } = new URL(url);
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ? `a model server on this computer (${host})` : `${host}, the provider in AI model settings`;
}
