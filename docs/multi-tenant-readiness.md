# Multi-tenant readiness

**Fabric is not multi-tenant.** This is a design, to keep today's code from blocking it. No
account, server, role or tenant described here exists. Do not describe Fabric as secure for many
tenants until identity, authorization and storage isolation run on a server and have been tested
against attack.

## What is ready

- `@fabric/core` and `@fabric/exec` have no notion of accounts or storage, so a server can use them as they are.
- Every stored record names its workspace, and all storage goes through one file.
- Receipts and capsules are portable and verify with no server.
- Each workspace has its own signing identity.

## What a hosted version needs

**Identity.** Sign-in through an identity provider, with a server session. The server gets the tenant
from the session and the membership table. **A tenant or workspace id sent by the browser is only a
request; it is never proof.**

**Membership and roles** (a proposal; checked on the server for every request):

| | Owner | Administrator | Operator | Verifier | Viewer |
| --- | --- | --- | --- | --- | --- |
| Read executions, receipts, capsules | Yes | Yes | Yes | Yes | Yes |
| Run and import | Yes | Yes | Yes | No | No |
| Record a human review | Yes | Yes | No | Yes | No |
| Settings, provider secrets | Yes | Yes | No | No | No |
| Members | Yes | Yes, not owners | No | No | No |
| Export all, delete workspace | Yes | No | No | No | No |

An operator does not review, so that nobody approves their own run.

**Storage isolation.** PostgreSQL with `tenant_id` in every table and key, foreign keys that
include it, and row level security, forced for the table owner too. The application connects with a role
that cannot bypass it, and sets the tenant for each transaction, never for a pooled connection.
Object storage and caches carry the tenant in the key and check it again on reading.

**Secrets.** Provider keys encrypted for each tenant with a key management service, never sent back
to the browser and never logged. Signing as in [workspace-security.md](workspace-security.md).

**Limits.** Quotas for requests, model spend, storage and concurrent runs, for each tenant. Outgoing
requests of server-side runs pass a fixed gate that refuses private addresses.

**Audit.** An append-only log of who did what in which tenant, kept apart from the application's role.

**Lifecycle.** Export in the backup format, deletion with a stated delay that includes backups, and
restore tests for one tenant that do not touch another.

## Adversarial tests to write with it

None of these can be run today, since there is nothing to attack.

| Attack | Must hold |
| --- | --- |
| Tenant A asks for B's record by id, in each endpoint | Same answer as for an id that does not exist |
| Workspace or tenant id changed in the path, body, header or token | Refused; the server uses its own |
| A person who is no member, or whose invitation was not accepted | Refused |
| Role removed or session revoked during a run | The next request is refused; the run cannot write |
| A query that forgets its tenant filter | Row level security returns nothing |
| Two tenants on the same pooled connection, in parallel | No row of the other, in thousands of mixed requests |
| Cache, queue or file storage with equal names in two tenants | No crossing |
| Provider key in logs, errors, receipts, exports | Not found |
| Viewer calls each write endpoint directly | Refused |
| Restore or deletion of A while B works | B is unchanged |
| Backup of A imported in B | New ids, B's own key, no reference to A |

## Order of work

1. Identity and server sessions. 2. Schema with row level security, and its attack tests.
3. Membership and roles. 4. Secrets and signing service. 5. Quotas and audit. 6. Import of local
backups. Nothing is offered to a second tenant before the first three pass.
