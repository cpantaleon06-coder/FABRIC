// Imported capsules and the visitor's re-runs, kept in this browser (IndexedDB), never sent anywhere.
import type { Capsule, Grade } from "@fabric/core";
import { generateSigningKey } from "@fabric/exec";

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
    const req = indexedDB.open("fabric", 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("capsules")) db.createObjectStore("capsules", { keyPath: "digest" });
      if (!db.objectStoreNames.contains("keys")) db.createObjectStore("keys");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("another tab holds an older version of Fabric's storage: close it and reload"));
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
export const getEntry = (digest: string) => tx<Entry | undefined>("readonly", (s) => s.get(digest));
export const putEntry = (e: Entry) => tx("readwrite", (s) => s.put(e));
export const deleteEntry = (digest: string) => tx("readwrite", (s) => s.delete(digest));

// This browser's receipt signing key. The private key cannot be exported: it never leaves the browser.
let signingKey: Promise<CryptoKeyPair> | null = null;
// One promise per page, so two first calls cannot create two keys.
export const browserSigningKey = () => (signingKey ??= loadSigningKey().catch((err) => { signingKey = null; throw err; }));
async function loadSigningKey(): Promise<CryptoKeyPair> {
  const db = await open();
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  try {
    const found = await done<CryptoKeyPair | undefined>(db.transaction("keys").objectStore("keys").get("receipts"));
    if (found) return found;
    const keys = await generateSigningKey();
    await done(db.transaction("keys", "readwrite").objectStore("keys").put(keys, "receipts"));
    return keys;
  } finally {
    db.close();
  }
}
