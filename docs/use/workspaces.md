# Local workspaces

A workspace is the boundary around one body of work: its capsules, executions, receipts, drafts, picks
and signing key. It lives in one browser and needs no account. The first visit opens the
**Personal Workspace**; *Manage this workspace and its data* creates, renames, exports, imports and deletes
others.

It is an idea of the application (`apps/web`). `@fabric/core` and `@fabric/exec` do not know that
workspaces exist, and receipts do not name them.

**This is not multi-tenant security.** No account, server, role or tenant exists in Fabric.

## Where data is, and where the model runs

| | Where |
| --- | --- |
| Capsules, executions, receipts, drafts, picks, signing key | IndexedDB in this browser, for this site's address |
| Provider key, model and address | The official runtime's own storage. One set for the browser, shared by all workspaces |
| Consents to contact another site, chat | In memory, until the page reloads |
| Model requests, with a provider key | The provider set in *AI model settings*, called from the browser |
| Model requests, with no key, on the hosted site | This site's function, then Cloudflare Workers AI |
| Model requests, with no key, in `fabric open` | The hosted site's function, then Cloudflare Workers AI. Off when the project names its own model |
| Calls to a partner site | That site, after the person agrees |

In `fabric open` the first screen is another team, in Python, with its memory in `.fabric/harness` of the project
(`docs/design/harness.md`). The task board that agents share (`fabric open`, `docs/use/cli.md`) is not in here: it is the folder
`.fabric/tasks` of the project.

A local workspace does not make the model local: what a run sends to its model leaves the
computer unless the model itself is on it.

## How it is stored

`apps/web/src/store.ts` is the only file that opens IndexedDB (database `fabric`, version 3).

| Store | Key | Holds |
| --- | --- | --- |
| `workspaces` | `id` | Name, creation time, picks, drafts, document checks, the last team session |
| `workspace_capsules` | `[workspace_id, digest]` | The capsule, this site's checks of it, the visitor's re-run and repair |
| `executions` | `[workspace_id, execution_id]` | Artifact, runtime, state, report, receipt, start and end |
| `keys` | `[workspace_id, "receipts"]` | A signing key pair whose private part cannot be exported |

- `openWorkspace(id)` returns methods that take no workspace id, so a caller cannot name another
  one by mistake. Lists read a key range; they do not read everything and filter.
- A record that names another workspace is refused. Each write first checks, in the same
  transaction, that the workspace still exists. Deleting one removes its records and key together.
- Changing workspace reloads the page: chat, remembered approvals and consents live in memory,
  and a reload is the one sure way that none of them passes to the next workspace.
- An execution with `completed_at: null` is one this page never saw end. It has no report and no
  receipt, so it cannot be taken for a finished or verified one. It is not resumed.
- Records never hold the prompt (the receipt has its hash), the chat or a provider key. The
  receipt does hold the agent's answer, which is what was verified.

**From version 2.** The browser upgrades the database in one transaction the first time the site
opens. What existed goes to the Personal Workspace, with the same signing key, so old receipts are
still trusted. A failure undoes everything, and the old list is deleted only when the new one holds
as many capsules. A site older than this one cannot open version 3: a rollback hides the data until
the new version returns.

## Backup

*Save a backup* writes one JSON file, `fabric.workspace/1`: name, picks, drafts, document checks with
their documents, capsules and executions. Imported drafts say *Imported*, because nothing can check who wrote them. It has no signing key, no provider key and no workspace id. It is not encrypted, and it
holds the agents' answers.

*Import* always makes a new workspace with its own new key. Nothing in the file is believed: seals
and grades are computed again, and each receipt's hashes, signature and log chain are checked again.
Each document check is worked out again and becomes read-only. Whatever fails is left out, and the page says which one and why. Imported receipts keep their
original signature and are shown as signed by a key this workspace does not trust.

## What the boundary stops

| Threat | Today |
| --- | --- |
| A bug in a component mixes workspaces | Stopped at the storage layer, and tested there |
| A forged or edited backup | Checked again on import, never merged |
| Another site | Stopped by the browser's same-origin rule |
| Script injected in the page | **Not stopped.** It could read every workspace and use every signing key, though not export one |
| Another person with the same browser profile | **Not stopped.** Use separate browser profiles |

A signature shows that the holder of a key signed. It does not name a person or a company, and
the time in it is the computer's own.

## Limits

- Clearing site data deletes every workspace, and the browser may evict it when the disk is full.
  A backup, made by hand, is the only copy.
- Data belongs to one address: `localhost` and the hosted site each have their own.
- On loopback hosts the runtime mirrors the provider key to a cookie that any port of that host can
  read, so give each local site its own host name.
- A saved run opens with its report and receipt, not with the inspection shown before it. Sites
  found in *Find agents* are not saved; the last manifest picked is.

A version for several organizations would need what a browser cannot give: identity, membership,
authorization and storage isolation enforced by a server. None of it is started.

`tests/e2e/workspace.e2e.mjs` checks migration (a forced failure, two tabs at once, an old tab that holds
the database), isolation, saved runs and backups in a real browser, with a scripted model.

## Drafts

They are the first screen of the hosted site. In `fabric open` they are in *Drafts, step by step*.

*Drafts* gives one task to three prompts, planner, reviewer and editor. With a model provider, the
planner and reviewer run at the same time and the editor receives both answers. Without one, open *Show all options*, copy each prompt
into another tool and paste the answer back. A role that fails says why, and *Continue* keeps the
finished answers. Drafts are saved in the workspace and its backup file. No rule checks a draft: read it yourself.

New Google AI Studio keys start on `gemini-3.5-flash-lite`; change it in *AI model settings*. In a live run on
31 Dec 2026 UTC the editor received both answers and gave the right total and remaining stock for an
order of 12, the draft survived a reload, and the downloaded task had no provider key. One planner call on
`gemini-3.8-flash` reached the two-minute limit. `node tests/e2e/studio.live.mjs`, after `pnpm build` and with `GEMINI_API_KEY`
in the local `.env`, repeats the three calls and uses your quota.
