// Imported capsules and the visitor's re-runs, kept in this browser (IndexedDB), never sent anywhere.
import type { Capsule, Grade } from "@fabric/core";

export type Entry = {
  digest: string; // the author's capsule digest, the key
  capsule: Capsule;
  intact: boolean;
  regraded: Grade;
  imported_at: string;
  mine?: Capsule; // the visitor's re-run, a child capsule of `capsule`
  repaired?: Capsule; // an approved repair of `mine`, its child capsule
};

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("fabric", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("capsules", { keyPath: "digest" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction("capsules", mode).objectStore("capsules"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).finally(() => db.close());
}

export const listEntries = async () => (await tx<Entry[]>("readonly", (s) => s.getAll())).sort((a, b) => b.imported_at.localeCompare(a.imported_at));
export const putEntry = (e: Entry) => tx("readwrite", (s) => s.put(e));
export const deleteEntry = (digest: string) => tx("readwrite", (s) => s.delete(digest));
