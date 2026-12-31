// Which workspace this tab works in, what it holds, and where its data goes.
import { keyIdOf, publicKeyOf } from "@fabric/exec";
import { useEffect, useState } from "react";
import { exportWorkspace, importWorkspace } from "./backup.ts";
import { download } from "./download.ts";
import { createWorkspace, deleteWorkspace, listWorkspaces, PERSONAL, type Workspace } from "./store.ts";
import { modelDestination, switchWorkspace, workspace } from "./workspace.ts";
import { Deep, Tool } from "./Tool.tsx";

const MAX_BACKUP_BYTES = 50 * 1024 * 1024;

export function WorkspaceBar({ engine }: { engine: any }) {
  const [all, setAll] = useState<Workspace[]>([]);
  const [held, setHeld] = useState<{ capsules: number; runs: number; key: string } | null>(null);
  const [name, setName] = useState("");
  const [created, setCreated] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [imported, setImported] = useState<{ id: string; notes: string[] } | null>(null);
  const me = all.find((w) => w.id === workspace.id);

  const load = async () => {
    const list = await listWorkspaces();
    if (!list.some((w) => w.id === workspace.id)) return switchWorkspace(PERSONAL); // deleted in another tab
    setAll(list);
    setName(list.find((w) => w.id === workspace.id)!.name);
  };
  const attempt = (work: () => Promise<unknown>) => { setProblem(null); return work().catch((err) => setProblem((err as Error).message)); };
  useEffect(() => { load().catch((err) => setProblem(`Nothing can be saved in this browser: ${err.message}`)); }, []);

  const count = async () => {
    const [capsules, runs, keys] = await Promise.all([workspace.listCapsules(), workspace.listExecutions(), workspace.signingKey()]);
    const h = { capsules: capsules.length, runs: runs.length, key: await keyIdOf(await publicKeyOf(keys.publicKey)) };
    setHeld(h);
    return h;
  };
  const readBackup = async (file: File) => {
    if (file.size > MAX_BACKUP_BYTES) throw new Error(`${file.name} is larger than 50 MB`);
    const text = await file.text();
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw new Error(`${file.name} is not JSON`); }
    setImported(await importWorkspace(data));
    await load();
  };
  const remove = async () => {
    const h = await count();
    if (!window.confirm(`Delete the workspace "${me!.name}" and its signing key? Files: ${h.capsules}. Runs: ${h.runs}. This cannot be undone. Save a backup first to keep a copy.`)) return;
    await deleteWorkspace(workspace.id);
    switchWorkspace(PERSONAL);
  };

  return (
    <Tool id="workspace" title="Your data" about="What this browser keeps, and how to save a copy.">
      <div className="actions">
        <label htmlFor="workspace-pick">Workspace</label>
        <select id="workspace-pick" value={workspace.id} disabled={!all.length} onChange={(e) => switchWorkspace(e.target.value)}>
          {all.length ? all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>) : <option value={workspace.id}>{problem ? "Not available" : "Loading"}</option>}
        </select>
        <span className="note">Saved in this browser only.</span>
      </div>
      {problem && <p className="warn" role="alert">{problem}</p>}
      {me && (
        <details onToggle={(e) => { if (e.currentTarget.open) attempt(count); }}>
          <summary>Save a copy, or add another workspace</summary>
          <ul>
            {held && <li>Files: {held.capsules}. Runs: {held.runs}.</li>}
            <li>Anyone who uses this browser can open it.</li>
            <li>What you ask the agent goes to {modelDestination(engine)}.</li>
            <li>A backup never has your AI key.</li>
          </ul>
          <form className="actions" onSubmit={(e) => { e.preventDefault(); attempt(async () => { await workspace.rename(name); await load(); }); }}>
            <label htmlFor="workspace-name">Name</label>
            <input id="workspace-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="ghost">Rename</button>
          </form>
          <form className="actions" onSubmit={(e) => { e.preventDefault(); attempt(async () => switchWorkspace(await createWorkspace(created))); }}>
            <label htmlFor="workspace-new">New workspace</label>
            <input id="workspace-new" required maxLength={60} value={created} onChange={(e) => setCreated(e.target.value)} />
            <button>Create and open</button>
          </form>
          <div className="actions">
            <button className="ghost" onClick={() => attempt(async () => download("fabric-workspace.json", await exportWorkspace(workspace)))}>Save a backup</button>
            {workspace.id !== PERSONAL && <button className="ghost" onClick={() => attempt(remove)}>Delete this workspace</button>}
          </div>
          <div className="actions">
            <label htmlFor="workspace-file">Open a backup as a new workspace</label>
            <input id="workspace-file" type="file" accept="application/json,.json" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) attempt(() => readBackup(file)); }} />
          </div>
          {imported && (
            <div role="status" id="workspace-imported">
              <p>Your backup is now a new workspace. Everything in it was checked again. <button className="ghost" onClick={() => switchWorkspace(imported.id)}>Open it</button></p>
              {imported.notes.length > 0 && <ul className="warn">{imported.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            </div>
          )}
          <Deep>
            {held && <p>This workspace signs its receipts with its own key <code style={{ overflowWrap: "anywhere" }}>{held.key}</code>, which cannot be exported.</p>}
            <p>Each workspace keeps its own capsules, runs, key and choices. All workspaces in this browser share the AI model settings and the provider key.</p>
          </Deep>
        </details>
      )}
    </Tool>
  );
}
