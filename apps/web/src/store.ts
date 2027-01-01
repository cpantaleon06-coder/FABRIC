// Workspaces, kept in this browser (IndexedDB) and never sent anywhere. The only file that opens
// the database. A caller gets the storage of one workspace: its id is part of every primary key and
// comes from that object, so no call can read or change another workspace's records.
import type { Capsule, Grade } from "@fabric/core";
import { generateSigningKey, type Approvals, type DocumentReview, type TeamSession } from "@fabric/exec";
import type { ExecutionRecord } from "./executions.ts";

export type Entry = {
  digest: string; // the author's capsule digest
  capsule: Capsule;
  intact: boolean;
  regraded: Grade;
  imported_at: string;
  mine?: Capsule; // the visitor's re-run, a child capsule of `capsule`
  repaired?: Capsule; // an approved repair of `mine`, its child capsule
};
// What this workspace last picked in Run and verify. Never a key: the runtime keeps the provider settings.
export type Settings = { manifest_url?: string; network?: string; runtime_id?: string; exam_id?: string; approvals?: Approvals; price?: { input: number; output: number } };
export type SavedReview = { review: DocumentReview; imported?: boolean }; // imported: someone else's, so it is only read
// files: the sources that a person added one by one. own: the text they pasted. notes: both together, what the agents get.
export type Project = { files?: { name: string; text: string }[]; own?: string; agents?: import("./harness.ts").Agent[]; reviewGate?: boolean; notes?: string; required?: string; id: string; goal: string; roles: string[]; answers: string[]; sources: string[] };
export type Workspace = { projects?: Project[]; id: string; name: string; created_at: string; settings: Settings; team?: TeamSession; reviews?: SavedReview[] }; // team: the last team session, its runs are in executions
export type WorkspaceContent = { projects?: Project[]; reviews?: SavedReview[]; settings: Settings; capsules: Entry[]; executions: ExecutionRecord[] };

const VERSION = 3;
export const PERSONAL = "personal"; // the default workspace; it holds what older versions saved
const STORES = ["workspaces", "workspace_capsules", "executions", "keys"];
const ownedBy = (id: string) => IDBKeyRange.bound([id], [id, []]); // every key [id, <text>]
const value = (e: Event) => (e.target as IDBRequest).result;
const newWorkspace = (id: string, name: string, settings: Settings = {}): Workspace => ({ id, name, created_at: new Date().toISOString(), settings });

// Versions 1 and 2 had one list of capsules and one signing key, "receipts", for the whole browser.
// All of this is one transaction: if anything fails or the page closes, the browser keeps version 2 as it was.
function upgrade(db: IDBDatabase, tx: IDBTransaction) {
  db.createObjectStore("workspaces", { keyPath: "id" }).add(newWorkspace(PERSONAL, "Personal Workspace"));
  db.createObjectStore("executions", { keyPath: ["workspace_id", "execution_id"] });
  const capsules = db.createObjectStore("workspace_capsules", { keyPath: ["workspace_id", "digest"] });
  if (db.objectStoreNames.contains("keys")) {
    const keys = tx.objectStore("keys");
    keys.get("receipts").onsuccess = (e) => {
      if (value(e)) { keys.add(value(e), [PERSONAL, "receipts"]); keys.delete("receipts"); }
    };
  } else db.createObjectStore("keys");
  if (db.objectStoreNames.contains("capsules"))
    tx.objectStore("capsules").getAll().onsuccess = (e) => {
      const old: Entry[] = value(e);
      for (const entry of old) capsules.add({ ...entry, workspace_id: PERSONAL });
      // The old list goes only once every capsule is in the new one.
      capsules.count().onsuccess = (n) => { if (value(n) === old.length) db.deleteObjectStore("capsules"); else tx.abort(); };
    };
}

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("fabric", VERSION);
    req.onupgradeneeded = () => upgrade(req.result, req.transaction!);
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close(); // a newer Fabric in another tab may upgrade
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    // The upgrade goes on by itself once the other tab lets go; this call does not wait for it.
    req.onblocked = () => { reject(new Error("another tab holds an older version of Fabric's storage: close it and reload")); req.onsuccess = () => req.result.close(); };
  });

// One transaction. `work` returns the request whose result is wanted; `refuse` undoes all of it.
async function run<T = void>(mode: IDBTransactionMode, work: (tx: IDBTransaction, refuse: (why: string) => void) => IDBRequest | void): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORES, mode);
    let why: string | null = null;
    let req: IDBRequest | void;
    try { req = work(tx, (w) => { why = w; tx.abort(); }); } catch (err) { tx.abort(); throw err; } // never half a write
    tx.oncomplete = () => resolve(req?.result as T);
    tx.onabort = () => reject(why ? new Error(why) : (tx.error ?? new Error("the browser stopped the write")));
  }).finally(() => db.close());
}

const cleanName = (name: string) => {
  const n = name.trim().slice(0, 60);
  if (!n) throw new Error("a workspace needs a name");
  return n;
};

export const listWorkspaces = async () => (await run<Workspace[]>("readonly", (tx) => tx.objectStore("workspaces").getAll())).sort((a, b) => a.created_at.localeCompare(b.created_at));

// A new workspace, with the content of a backup when there is one: all of it is saved, or none.
export async function createWorkspace(name: string, content?: WorkspaceContent): Promise<string> {
  const w = newWorkspace(crypto.randomUUID(), cleanName(name), content?.settings);
  await run("readwrite", (tx) => {
    tx.objectStore("workspaces").add({ ...w, projects: content?.projects ?? [], reviews: content?.reviews ?? [] });
    for (const c of content?.capsules ?? []) tx.objectStore("workspace_capsules").add({ ...c, workspace_id: w.id });
    for (const x of content?.executions ?? []) tx.objectStore("executions").add({ ...x, workspace_id: w.id });
  });
  return w.id;
}

export async function deleteWorkspace(id: string) {
  if (id === PERSONAL) throw new Error("the Personal Workspace cannot be deleted");
  await run("readwrite", (tx) => {
    tx.objectStore("workspaces").delete(id);
    for (const s of STORES.slice(1)) tx.objectStore(s).delete(ownedBy(id));
  });
}

export type WorkspaceStorage = ReturnType<typeof openWorkspace>;
export function openWorkspace(id: string) {
  const GONE = "this workspace was deleted, so nothing was saved";
  const list = <T,>(store: string) => run<T[]>("readonly", (tx) => tx.objectStore(store).getAll(ownedBy(id)));
  const get = <T,>(store: string, key: string) => run<T | undefined>("readonly", (tx) => tx.objectStore(store).get([id, key]));
  const remove = (store: string, key: string) => run("readwrite", (tx) => { tx.objectStore(store).delete([id, key]); });
  // Every write first sees that the workspace still exists, in the same transaction.
  const change = (act: (w: Workspace, tx: IDBTransaction) => void) =>
    run("readwrite", (tx, refuse) => { tx.objectStore("workspaces").get(id).onsuccess = (e) => (value(e) ? act(value(e), tx) : refuse(GONE)); });
  const put = async (store: string, record: object) => {
    const owner = (record as { workspace_id?: string }).workspace_id;
    if (owner !== undefined && owner !== id) throw new Error("this record belongs to another workspace");
    await change((_, tx) => { tx.objectStore(store).put({ ...record, workspace_id: id }); });
  };
  const KEY = [id, "receipts"];
  const readKey = () => run<CryptoKeyPair | undefined>("readonly", (tx) => tx.objectStore("keys").get(KEY));
  let key: Promise<CryptoKeyPair> | null = null;
  async function loadKey(): Promise<CryptoKeyPair> {
    const found = await readKey();
    if (found) return found;
    const made = await generateSigningKey();
    // Another tab may have made one since: the first one saved is the workspace's key.
    await change((_, tx) => { const keys = tx.objectStore("keys"); keys.count(KEY).onsuccess = (e) => { if (!value(e)) keys.add(made, KEY); }; });
    return (await readKey())!;
  }

  return {
    id,
    info: () => run<Workspace | undefined>("readonly", (tx) => tx.objectStore("workspaces").get(id)),
    rename: async (name: string) => { const n = cleanName(name); await change((w, tx) => { tx.objectStore("workspaces").put({ ...w, name: n }); }); },
    saveSettings: (s: Settings) => change((w, tx) => { tx.objectStore("workspaces").put({ ...w, settings: { ...w.settings, ...s } }); }),
    saveProject: (project: Project, debit?:number) => change((w, tx) => {
      const prior=w.projects?.find(p=>p.id===project.id);
      if(prior && (prior.agents?.some((a,i)=>(a.spent??0)>0 && !project.agents?.[i]) ||
        project.agents?.some((a,i)=>(a.spent??0)!==(prior.agents?.[i]?.spent??0)+(i===debit?1:0)))) { tx.abort(); return; }
      const others = (w.projects ?? []).filter(p => p.id !== project.id);
      tx.objectStore("workspaces").put({ ...w, projects: [project, ...others] });
    }),
    deleteProject: (id: string) => change((w, tx) => {
      tx.objectStore("workspaces").put({ ...w, projects: w.projects?.filter(p => p.id !== id) });
    }),
    saveReview: (x: SavedReview) => change((w, tx) => { tx.objectStore("workspaces").put({ ...w, reviews: [x, ...(w.reviews ?? []).filter((r) => r.review.id !== x.review.id)] }); }),
    deleteReview: (review: string) => change((w, tx) => { tx.objectStore("workspaces").put({ ...w, reviews: w.reviews?.filter((r) => r.review.id !== review) }); }),
    saveTeam: (team: TeamSession) => change((w, tx) => { tx.objectStore("workspaces").put({ ...w, team }); }),
    listCapsules: async () => (await list<Entry>("workspace_capsules")).sort((a, b) => b.imported_at.localeCompare(a.imported_at)),
    getCapsule: (digest: string) => get<Entry>("workspace_capsules", digest),
    putCapsule: (e: Entry) => put("workspace_capsules", e),
    deleteCapsule: (digest: string) => remove("workspace_capsules", digest),
    listExecutions: async () => (await list<ExecutionRecord>("executions")).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    getExecution: (execution_id: string) => get<ExecutionRecord>("executions", execution_id),
    putExecution: (r: ExecutionRecord) => put("executions", r),
    deleteExecution: (execution_id: string) => remove("executions", execution_id),
    // This workspace's receipt signing key, made on first use. The private key cannot be exported:
    // it never leaves the browser. One promise per page, so two first calls share one key.
    signingKey: () => (key ??= loadKey().catch((err) => { key = null; throw err; })),
  };
}
