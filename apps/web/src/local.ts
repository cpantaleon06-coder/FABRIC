// What the installed Fabric (packages/cli/src/open.ts) does for this page: agents, folders and shared notebooks.
import { token } from "./token.ts";

export type Here = { folder: string; recent: string[]; agents: { id: string; name: string }[]; command: string };
export type SharedRow = { id: string; goal: string; by: string; at: string; rev: string };

export async function local<T>(method: string, params: object = {}, signal?: AbortSignal): Promise<T> {
  const r = await fetch("/api/local", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ method, params }), signal });
  const body = await r.json();
  if (!r.ok) throw new Error(body.error);
  return body;
}

// A seat of the team is a model's name, or a program of this computer: "agent:codex".
export const isAgent = (model: string) => model.startsWith("agent:");
export const agentName = (model: string, here?: Here) => here?.agents.find((a) => "agent:" + a.id === model)?.name ?? model.slice(6);
