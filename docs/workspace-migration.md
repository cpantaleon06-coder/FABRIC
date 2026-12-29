# Workspace migration

Database `fabric`, version 2 to 3. It runs by itself the first time the new site opens.

| Before (v2) | After (v3) |
| --- | --- |
| Store `capsules`, key `digest` | Store `workspace_capsules`, key `[workspace_id, digest]` |
| Store `keys`, key `"receipts"` | Store `keys`, key `["personal", "receipts"]`: the same key pair |
| None | Store `workspaces`, with the Personal Workspace |
| None | Store `executions`, key `[workspace_id, execution_id]` |

Everything that existed goes to the Personal Workspace. Receipts are not touched: they are
files, and the key that signed them is the same, so they still verify and are still trusted.

## Why it cannot lose data

All of it happens in the one transaction that the browser gives to an upgrade.

- **Failure or closed page.** The browser undoes the whole transaction and the database stays at
  version 2 with every record. The next visit tries again.
- **The old list is deleted last**, and only when the new store holds as many capsules as the old.
  Any other count stops the upgrade.
- **Run twice.** The browser runs an upgrade once for each version. Two tabs opening together
  wait for each other.
- **An old tab holds the database.** The new page says to close it and reload. Nothing changes
  until the old tab lets go.

## Going back

A site older than this one cannot open a version 3 database: the browser refuses, and the old
site shows its capsules as unavailable. The data stays. So a rollback of the site hides the data
until the new version returns. Export a backup first if a rollback is planned.

## Evidence

`e2e/workspace.e2e.mjs` makes a version 2 database in a real browser and checks a failure forced halfway
through, the next try from two tabs at once, an old tab that holds the database, a second opening, and a
browser with nothing to move. The count check has no test of its own.

By hand, on 28 December 2026, in one browser profile and address: the site built from `370c95e`
imported five capsules, ran one again and signed a receipt. The new build then opened it. The five
capsules and the re-run were there, the database went from version 2 to 3, and the old receipt was
consistent and signed by a trusted key.
