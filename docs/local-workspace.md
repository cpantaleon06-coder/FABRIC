# Local workspaces

Fabric needs no account. The first visit opens the **Personal Workspace**. *Manage this
workspace* creates, renames, exports, imports and deletes others.

## Where data is, and where the model runs

These are two questions, and the site answers both on the page.

| | Where |
| --- | --- |
| Capsules, executions, receipts, picks, signing key | IndexedDB in this browser, for this site's address |
| Model requests, with a provider key | The provider set in *AI model settings*, called from the browser |
| Model requests, with no key, on the hosted site | This site's function, then Cloudflare Workers AI |
| Model requests, with a local model | The address set in *AI model settings*, such as a server on this computer |
| Calls to a partner site | That site, after the person agrees |

A local workspace does not make the model local. Whatever a run sends to its model leaves the
computer unless the model itself is on it. The official runtime already accepts a custom address,
so a local model server that speaks the same protocol needs no new code in Fabric. This was not
tested as part of the workspace work.

## What is kept for each workspace

Capsules with their re-runs and repairs, executions with reports and receipts, the last picks in
*Run and verify*, and a signing key. **Provider settings are not**: the official runtime keeps one
set for the browser, so all workspaces share them.

## Backup

*Export a backup* writes one JSON file, `fabric.workspace/1`: name, picks, capsules and
executions. It has no signing key, no provider key and no workspace id. The file is not encrypted,
and it holds the agents' answers.

*Import* always makes a new workspace with its own new key. Nothing in the file is believed:

- Capsule seals and grades are computed again.
- Each receipt's hashes and signature, and each log's chain, are checked again. The report must
  say what its receipt says.
- Whatever fails is left out, and the page says which one and why.
- Receipts keep their original signature. The new workspace reports its signer as one it does not
  trust, because it is another key.

## Limits

- Clearing site data deletes every workspace. The browser may also evict it when the disk is
  full. The backup is the only copy.
- Losing the browser profile loses the signing keys. Receipts signed before stay verifiable.
- Data belongs to one address: `localhost`, a machine's name and the hosted site each have their own.
- Anyone who can use the browser profile can open every workspace.

## ADR: a workspace on the machine

**Status:** design only. Nothing of this is built.

**Context.** A browser workspace is bound to one browser profile and one address. A small service on
the computer could keep workspaces in files, share them between browsers and coding agents, and
make real backups.

**Decision.** Not now. The browser workspace meets the present need with no installation, and a
local service opens an attack surface that must be closed first (see
[workspace-security.md](workspace-security.md)).

**Shape, if it is built.** A Node process that the person starts, bound to `127.0.0.1`. One
SQLite file per workspace, with a directory for its artifacts. An HTTP API with the same operations
as `openWorkspace`, so that `store.ts` changes and the components do not.

| | |
| --- | --- |
| Benefits | Survives clearing the browser. Shared by browsers and the capsule CLI. Backup is a file copy. File permissions of the operating system |
| Limits | Must be installed and updated. Does not serve the hosted site without extra care (mixed content, private network access rules). No more than one person's machine |
| Needs | Node 22 or later. Its built-in `node:sqlite` avoids a new dependency, but Node 22 still marks it experimental; that must be settled first |
| Rejected | Electron (a second browser to ship and patch). A daemon that starts by itself (a listener nobody asked for) |
