# Workspace security

## What the boundary is, and is not

Local workspaces keep bodies of work apart **from each other's mistakes**. The storage code gives
no way to read, change, delete or sign for another workspace, and tests check it below the interface.

They are **not** a defence against code that runs in the page or a person at the computer. All
workspaces of one site share one origin, and the browser separates origins, not workspaces.
**Local workspace tests do not constitute proof of hosted multi-tenant isolation.**

| Threat | Today |
| --- | --- |
| A bug in a component mixes workspaces | Stopped at the storage layer |
| A forged or edited backup | Checked again on import, never merged, never trusted for keys, seals or grades |
| Chat or consent passing to another workspace | A change of workspace reloads the page |
| Script injected in the page | **Not stopped by workspaces.** It could read every workspace and use every signing key, though not export one |
| Another person with the same browser profile | **Not stopped.** Use separate browser profiles |
| Another site | Stopped by the browser's same-origin rule |

## Signing keys

| Scope considered | Decision |
| --- | --- |
| Browser (as before) | Rejected: one identity would link all workspaces and vouch for all of them |
| **Workspace** | **Chosen.** Each makes its own on first use. The Personal Workspace keeps the key that existed |
| User or organization | Needs accounts and a server. Not built |

- The private part is not extractable. No export, backup or receipt contains it.
- A workspace trusts only its own key. A receipt from another workspace is shown as signed by a key
  that is not trusted.
- A signature shows that the holder of a key signed. It does not name a person or a company, and
  the time in it is the computer's own.
- Deleting a workspace deletes its key. Its receipts stay verifiable, as the public part is in them.

**Hosted keys (design only).** An organization's key would live in a key management service. The
server asks it to sign a receipt hash after it checks who asks and for which tenant. The private
part never reaches the application or the browser, each tenant has its own key, and rotation keeps
old public keys available for old receipts.

## Provider credentials

They belong to the official runtime, which stores them for the browser and not for a workspace.
Fabric does not copy them into executions, receipts, settings or backups; the tests search for
the key in a full backup. Error texts are scrubbed of the key before they are kept. On loopback
hosts the runtime also mirrors them to a cookie that any port of that host can read, so give each
local site its own host name.

## A local service: requirements before it is built

`localhost` is not proof of safety: any page in the browser can send requests to it.

1. Listen on `127.0.0.1` only. Never on all interfaces.
2. Check `Host` against an exact list, which stops DNS rebinding. Check `Origin` the same way.
3. Require a random capability token on every request, made at each start and given to the page out
   of band. Never in a URL. No cookies, so there is nothing for CSRF to use.
4. Allow exact origins in CORS, never `*` and never a reflected origin.
5. Take ids, not paths. Each workspace has one directory; resolve and check every path inside it,
   symbolic links included.
6. Limit body size, time, concurrent requests and disk use for each workspace.
7. Never run a command that comes from a capsule, artifact, receipt or remote agent. A capsule's
   command check is run by the person, as today.
8. Never give a remote agent a local file. Reading one needs the person's choice of that file.
9. Log what was asked, without contents or tokens.
