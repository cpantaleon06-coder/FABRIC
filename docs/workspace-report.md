# Workspace engineering report

28 December 2026. Local browser workspaces. Hosted multi-tenancy is design only.

## New files

| File | What |
| --- | --- |
| `apps/web/src/workspace.ts` | The active workspace, changing it, and where the model's requests go |
| `apps/web/src/executions.ts` | A run as a saved record and back; checks of an imported one |
| `apps/web/src/backup.ts` | Export and import |
| `apps/web/src/WorkspaceBar.tsx` | Selector and management |
| `apps/web/src/download.ts` | One download helper, in place of two copies |
| `e2e/workspace.e2e.mjs`, `e2e/storage.ts` | Browser tests, on the app's own storage code |
| `docs/workspace-*.md`, `docs/local-workspace.md`, `docs/multi-tenant-readiness.md` | Audit, design, migration, security, readiness, this report |

## Changed files

`store.ts` (rewritten), `Workbench.tsx`, `CapsulePanel.tsx`, `Ledger.tsx`, `main.tsx`, `fabric.css`;
`scripts/judge-check.mjs` and `bench/test/judge.test.ts` (three new report lines, and the browser
checks now run at the same time); `e2e/exec.e2e.mjs`, `e2e/capsule.e2e.mjs`, `e2e/package.json`; `README.md`,
`docs/architecture.md`, `docs/exec.md`, `docs/capsules.md`.

Not touched: `packages/core`, `packages/exec`, `apps/partner`, the vendored runtime. No new dependency.

## Interfaces and storage

`listWorkspaces`, `createWorkspace`, `deleteWorkspace`, `openWorkspace(id)`; `ExecutionRecord`;
the backup format `fabric.workspace/1`. IndexedDB goes from version 2 to 3. See
[workspace-architecture.md](workspace-architecture.md) and [workspace-migration.md](workspace-migration.md).

## Tests

| Check | Result |
| --- | --- |
| `pnpm judge:check` | PASS, 20 of 20 lines, none left untested |
| Unit tests | 124 passed |
| Workspace browser checks | 35 passed: 19 on saved runs and backups, 7 on migration, 9 on isolation. Run three more times at once, same result |
| Earlier browser checks | All pass |
| Official checker | PASS on both sites |
| Migration by hand, from the previous build | Five capsules, one re-run and the signing key kept; an old receipt still trusted |
| Tests of the tests | Three faults put in `store.ts` on purpose (lists without a range, one key for all, foreign records accepted). Each was caught, and removed |

The browser checks use a scripted model. The new code has not run with a live model.

## Known limits

- Workspaces share one origin and one browser profile. They do not stop injected code or another
  person at the same computer.
- Provider settings are shared by all workspaces, because the official runtime stores them.
- Clearing site data deletes everything. Backups are made by hand and are not encrypted.
- A saved run opens with its report and receipt, not with the inspection shown before it.
- A run stopped by closing the page is kept as not finished. It is not resumed.
- Sites found in *Discover* are not saved; the last manifest picked is.
- An older build of the site cannot open the new storage. A rollback hides the data until the new
  version is back.

## Left for multi-tenancy

Everything that needs a server: identity, membership and roles, authorization, database isolation, tenant
secrets, quotas, audit, deletion. None is started. See
[multi-tenant-readiness.md](multi-tenant-readiness.md).
