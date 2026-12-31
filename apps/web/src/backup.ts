// One workspace as a file, and back. The file never holds a signing key or a provider key. An
// import always makes a new workspace, with its own key: it never merges into one or replaces one.
import { regrade, verifyCapsule, type Capsule } from "@fabric/core";
import { verifyDocumentReview } from "@fabric/exec";
import { checkRecord, type ExecutionRecord } from "./executions.ts";
import { createWorkspace, type Project, type Entry, type SavedReview, type Settings, type WorkspaceStorage } from "./store.ts";

const SCHEMA = "fabric.workspace/1";
export type Backup = { projects?: Project[]; reviews?: SavedReview[]; schema: typeof SCHEMA; exported_at: string; name: string; settings: Settings; capsules: Entry[]; executions: ExecutionRecord[] };

// The workspace's id means nothing outside this browser, so it stays here.
const portable = <T extends object>(r: T) => { const { workspace_id: _, ...rest } = r as T & { workspace_id?: string }; return rest as unknown as T; };

export async function exportWorkspace(ws: WorkspaceStorage): Promise<Backup> {
  const [w, capsules, executions] = await Promise.all([ws.info(), ws.listCapsules(), ws.listExecutions()]);
  if (!w) throw new Error("this workspace does not exist");
  return { schema: SCHEMA, exported_at: new Date().toISOString(), name: w.name, projects: w.projects ?? [], reviews: w.reviews ?? [], settings: w.settings, capsules: capsules.map(portable), executions: executions.map(portable) };
}

// The file is untrusted: every seal, grade and receipt is checked again here, none is read from it.
export async function importWorkspace(data: any): Promise<{ id: string; notes: string[] }> {
  if (data?.schema !== SCHEMA || typeof data.name !== "string" || !Array.isArray(data.capsules) || !Array.isArray(data.executions)) throw new Error("not a Fabric workspace backup");
  const notes: string[] = [];
  const projects: Project[] = [];
  if (!Array.isArray(data.projects ?? [])) throw new Error("Invalid project list");
  for (const p of data.projects ?? []) {
    const triple = (a: unknown) => Array.isArray(a) && a.length === 3 && a.every(v => typeof v === "string");
    if (typeof p?.goal !== "string" || !triple(p.roles) || !triple(p.answers))
      throw new Error("Invalid project in backup");
    projects.push({ id: crypto.randomUUID(), goal: p.goal, roles: p.roles, answers: p.answers,
      sources: p.answers.map((answer: string) => answer ? "Imported" : "") });
  }
  const reviews: SavedReview[] = [];
  if (!Array.isArray(data.reviews ?? [])) throw new Error("Invalid document checks");
  for (const [i, x] of (data.reviews ?? []).entries()) {
    const c = await verifyDocumentReview(x?.review);
    if (c.valid && !reviews.some((r) => r.review.id === x.review.id)) reviews.push({ review: x.review, imported: true });
    else notes.push(`Document check ${i + 1} was left out: ${c.problems[0] ?? "it is there twice"}.`);
  }
  // The approvals a file asks for are not taken from it: a new workspace asks before everything.
  const settings: Settings = {};
  for (const k of ["manifest_url", "network", "runtime_id", "exam_id"] as const) if (typeof data.settings?.[k] === "string") settings[k] = data.settings[k];

  const capsules = new Map<string, Entry>();
  const child = async (c: unknown, parent: Capsule) => { const v = await verifyCapsule(c); return v.ok && v.intact && v.capsule.parent === parent.digest ? v.capsule : undefined; };
  for (const [i, e] of data.capsules.entries()) {
    const v = await verifyCapsule(e?.capsule);
    if (!v.ok) { notes.push(`Capsule ${i + 1} was left out: it is not a valid capsule.`); continue; }
    const mine = e.mine && (await child(e.mine, v.capsule));
    const repaired = mine && e.repaired && (await child(e.repaired, mine));
    if ((e.mine && !mine) || (e.repaired && !repaired)) notes.push(`Capsule ${i + 1}: a run of it was left out, because its seal or its parent does not hold.`);
    const imported_at = Number.isNaN(Date.parse(e.imported_at)) ? new Date().toISOString() : new Date(e.imported_at).toISOString();
    capsules.set(v.capsule.digest, { digest: v.capsule.digest, capsule: v.capsule, intact: v.intact, regraded: await regrade(v.capsule), imported_at, ...(mine ? { mine } : {}), ...(repaired ? { repaired } : {}) });
  }
  const executions = new Map<string, ExecutionRecord>();
  for (const [i, x] of data.executions.entries()) {
    const c = await checkRecord(x);
    if ("problem" in c) notes.push(`Execution ${i + 1} was left out: ${c.problem}.`);
    else executions.set(c.record.execution_id, c.record);
  }
  return { id: await createWorkspace(data.name, { projects, reviews, settings, capsules: [...capsules.values()], executions: [...executions.values()] }), notes };
}
