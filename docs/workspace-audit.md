# Workspace audit

What Fabric kept, where, and who could reach it before workspaces (commit `370c95e`,
28 December 2026), and what that means for workspaces. The result is in
[workspace-architecture.md](workspace-architecture.md).

## Where information lived

| Information | Place | Lifetime | Scope |
| --- | --- | --- | --- |
| Capsules, with the visitor's re-run and repair | IndexedDB `fabric` v2, store `capsules`, key: digest | Until removed or site data is cleared | Browser and origin |
| Receipt signing key (ECDSA P-256, private part not extractable) | IndexedDB `fabric` v2, store `keys`, key `"receipts"` | Same | Browser and origin |
| Execution shown in *Run and verify*: events, result, report, receipt | React state | Until reload or the next run | Page |
| Picks in *Run and verify* and *Discover* | React state | Until reload | Page |
| Consent for each external origin | `OriginGate` in memory (`gate.ts`) | Until reload | Page |
| Assistant chat, tool trace, the runtime's "always allow" choices | Official runtime, in memory | Until reload | Page |
| Provider key, model and address | Official runtime (`byok.js`): localStorage `nsweb-byok-profiles-v1`, and sessionStorage for the tab. On loopback hosts also a host cookie | Until cleared in AI model settings | Browser and origin |
| Deployed networks, manifests, `agent-facts.json` | Static files | Per deployment | Public |

`packages/core` and `packages/exec` store nothing. There is no server-side storage of visitor
data in this repository. On the hosted site the free model is reached through this site's
function and Cloudflare Workers AI, and Cloudflare is the host, so Cloudflare handles those requests.

## Findings

1. **Executions were lost on reload** unless the visitor downloaded the receipt.
2. **One signing key for the browser.** Adding workspaces without changing this would have
   made it the shared identity of all of them.
3. **The key of a capsule was its digest alone**, so two workspaces could not hold the same
   capsule with different re-runs.
4. **The provider key belongs to the runtime**, which Fabric does not edit. It cannot be given a
   workspace without a change upstream.
5. **`store.ts` was already the only file that opened the database.** The boundary existed; it
   had no owner in it.

## Classification

| Class | What |
| --- | --- |
| Persisted | Capsules, signing key, provider settings |
| Volatile | Executions, picks, consents, chat |
| Only in the browser | All of the above |
| Credentials and secrets | Provider key, private signing key |
| Must stay local | Both secrets. Chat and consents, which are not stored at all |
| May be shared, when the person chooses | Capsules, receipts, a workspace backup. A receipt holds the agent's answer and a hash of the input |
| Must never cross workspaces | Capsules and their re-runs, executions, picks, the signing key, consents, chat |
