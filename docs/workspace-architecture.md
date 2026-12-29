# Workspace architecture

*Local-first by default. Isolated by design. Share only by explicit policy.*

A workspace is the boundary around one body of work: its capsules, executions, receipts, picks
and signing key. It is an idea of the application (`apps/web`). `@fabric/core` and
`@fabric/exec` do not know that workspaces exist, and receipts do not name them.

## Three words, kept apart

| Term | Meaning | Today |
| --- | --- | --- |
| Tenant | An organization's security boundary, enforced by a server | Does not exist |
| Workspace | An environment for work. In a hosted Fabric it would belong to one tenant | Exists, in one browser |
| User (principal) | Who acts | Does not exist. Whoever can use the browser profile can open every workspace in it |

## Domain model

| Object | Key | Holds |
| --- | --- | --- |
| `Workspace` | `id` | Name, creation time, picks (`settings`) |
| `Entry` (capsule) | `[workspace_id, digest]` | The capsule, this site's checks of it, the visitor's re-run and repair |
| `ExecutionRecord` | `[workspace_id, execution_id]` | Artifact name, version and hashes, runtime and version, state, report, receipt, start and end |
| Signing key | `[workspace_id, "receipts"]` | A key pair whose private part cannot be exported |

A workspace has many of each of the first two, and one key. The id of the default workspace is
`personal`; the others are random UUIDs.

**An execution record** wraps the receipt, it does not change it. With a receipt, the events and
errors are inside it and are not saved twice. Without one, the record keeps the events it has.
`completed_at: null` means that this page never saw the run end: the page closed, or the run is
still going in another tab. Such a record has no report and no receipt, so it cannot be taken for a
completed or verified one. It never holds the prompt (the receipt has its hash), the chat or a key.
The receipt does hold the agent's answer, which is what was verified.

**Portable:** capsules, receipts, backups. None names a workspace, a path or a person.
**Local to a workspace:** picks, the key, the records around receipts.

## Considered and left out

| Entity | Why not now |
| --- | --- |
| Tenant, User, Membership, WorkspaceRole | They mean nothing without a server that enforces them. In a browser they would only look like security. See [multi-tenant-readiness.md](multi-tenant-readiness.md) |
| Project | Nothing in Fabric groups work below a workspace yet |
| ArtifactReference | Three fields inside `ExecutionRecord`, with no life of their own |
| WorkspacePolicy | The policies that exist (consent for each origin, blocked hosts, budgets) are the same for all. Consent is asked again on every page load, which is stricter than remembering it |

## The storage boundary

`apps/web/src/store.ts` is the only file that opens IndexedDB. Components never see the database.

```ts
listWorkspaces(); createWorkspace(name, content?); deleteWorkspace(id);
const ws = openWorkspace(id);
ws.info(); ws.rename(name); ws.saveSettings(settings);
ws.listCapsules(); ws.getCapsule(digest); ws.putCapsule(entry); ws.deleteCapsule(digest);
ws.listExecutions(); ws.getExecution(id); ws.putExecution(record); ws.deleteExecution(id);
ws.signingKey();
```

- The methods of `ws` take no workspace id, so a caller cannot name another workspace by
  mistake. The id comes from the object and is part of the primary key.
- Lists read a key range that starts with that id. They do not read everything and filter.
- A record that already names another workspace is refused.
- Each write first checks, in the same transaction, that the workspace still exists. A tab left
  open on a deleted workspace cannot bring part of it back.
- Deleting a workspace removes its records and key in one transaction.

Receipts are stored inside execution records, not in a store of their own: a receipt here always
belongs to one execution. `backup.ts` exports and imports; `executions.ts` turns a run into a
record and back, and checks imported ones.

## Which workspace is active

The id is kept for the tab (sessionStorage) and as the default for new tabs (localStorage). An
unknown id falls back to `personal`. **Changing workspace reloads the page**: the runtime's chat,
its remembered approvals and the page's consents live in memory, and a reload is the one sure way
that none of them passes to the next workspace.

## Migration

One step, inside the browser's own upgrade transaction. See
[workspace-migration.md](workspace-migration.md).
