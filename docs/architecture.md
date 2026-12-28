# Architecture

FABRIC is an open execution-assurance layer for the Agentic Web. It inspects published agent
networks, evaluates runtime compatibility, enables controlled execution and produces
evidence-rich execution records that can be independently inspected and verified.

It is not an agent framework, an orchestration framework or a multi-agent application. It
works on networks other people already publish, in the Open Agentic Web format, and adds no
agent format or protocol of its own. Nothing in it is specific to one industry: the demo
sites sell machine parts only because a shop makes exams easy to grade.

## The problem

When work is delegated to an agent network on another site or runtime, the receiver needs
to know: whether the network can run on its runtime, what it needs, what restricts it,
which artifact and version ran, what happened during the run, which evidence supports the
result, whether the record was changed afterwards, and whether any verification was
actually performed. FABRIC answers each of these with a separate, recorded result.

## Components

| Part | Where | Role |
| --- | --- | --- |
| Execution-assurance component | `packages/exec` (`@fabric/exec`) | The product. Inspection, requirements, compatibility, envelopes, runtime contract and registry, lifecycle, event log, verification, provenance, receipts and their signatures, discovery. |
| Capsule system | `packages/core` (`@fabric/core`) | Complementary. Work capsules and their seal, exams graded by fixed code, the run loop, passports, teams, credit and the ledger. `@fabric/exec` uses its hashing, canonical JSON and exams. |
| Browser runtime | `apps/web/public/runtime/`, `apps/partner/runtime/` | The official Open Agentic Web runtime, copied unchanged (commit in `SOURCE.md`). It runs networks in a site's page and asks for consent before each partner call. FABRIC never edits it. |
| Applications | `apps/web/src`, `apps/partner`, `bench`, `e2e` | Demonstrations and checks. The web app renders what the packages return (*Run and verify*, *Discover*, capsules, ledger, passport); it holds the page's consent gate (`gate.ts`), the browser's signing key and IndexedDB storage. The partner is a second site on its own origin. |

### `@fabric/exec`

| Responsibility | Entry points |
| --- | --- |
| Artifact inspection | `inspectArtifact`, `recheckArtifact` |
| Capability requirements | `requirementsOf`, `peersOf` |
| Runtime compatibility | `evaluateCompatibility`, `compatibilityReport` |
| Execution envelopes | `createEnvelope`, `validateEnvelope` |
| Runtime contract and registration | `RuntimeAdapter`, `RuntimeRegistry`, `browserRuntime`, `directRuntime` |
| Execution lifecycle and state | `runLifecycle`, `canTransition`, `canResume`, `runOperation` |
| Evidence | `EventLog` (SHA-256 hash chain) |
| Verification and provenance | `verifyResult` with `Validator`s and `Oracle`s |
| Receipts | `buildReceipt`, `verifyReceipt`, `signReceipt`, `generateSigningKey` |
| Discovery | `probeSite`, `probeSites`, `parseSiteList` |

`docs/exec.md` describes each step; `docs/discovery.md` describes discovery.

### What stays outside it

- The runtime's engine. `browserRuntime` takes a `createEngine` function, so the caller
  supplies the official runtime (the web app loads it from the site). `directRuntime` is
  FABRIC's own small engine for a site's own networks.
- Policy decisions that belong to a person: the consent card (runtime), the page's origin
  gate (app), and the human review recorded in a receipt (app form, package record).
- Keys. The visitor's model key stays in the browser; the signing key lives in the app's
  IndexedDB and is not exportable.

## Guarantees, kept apart

These are different guarantees. FABRIC reports each one on its own and never lets one stand
in for another.

| Guarantee | What establishes it | What it does not show |
| --- | --- | --- |
| Artifact integrity | SHA-256 of the manifest, each network and the actions module, taken at inspection and checked again around the run. | That the network is correct or safe. On `oaw-browser`, a change undone between the two checks is not caught. |
| Receipt authenticity | An ECDSA P-256 signature over the receipt hash, checked by `verifyReceipt` against keys you trust. | Who holds the key: a signature names a key, not a person. The event log alone is tamper-evident, not tamper-proof. |
| Execution correctness | The execution stage: the log's chain holds, states move legally, the final state matches the reported status, no operation is left pending. | That the answer is right. A consistent record of a wrong answer is still consistent. |
| Independent verification | Oracles (code, authoritative source, human, domain) that confirm or refute each claim. With none, the record says verification was not performed. | Truth in general. An `agent` oracle's agreement is recorded as agreement, never as proof. |
| Human approval | A separate review status (`APPROVED`, `REJECTED`, `NEEDS_REVISION`, `NOT_REVIEWED`). | Any technical result. It is never merged into the verification status. |

Deterministic checks (fixed code, such as exam grading) are a fifth kind of evidence: they
say PASS, FAIL or CANNOT CHECK for what the code covers, and nothing about the rest.

## Using it from another system

FABRIC does not ask anyone to replace their agents, networks or orchestration. Through the
interfaces that exist today, another system can:

1. **Inspect** any site that publishes an `agent-manifest.json`, with its own `fetch`
   (`inspectArtifact(url, fetch)`), and read the requirements and the compatibility of
   each network against any runtime description.
2. **Run** a site's own network on a registered runtime with `runLifecycle`, or register
   its own runtime by implementing `RuntimeAdapter` and writing its events to the log it is
   given.
3. **Verify** a result with its own validators and oracles (`verifyResult`), and check a
   receipt it received from someone else (`verifyReceipt`), with no run at all.
4. **Exchange work** as capsules (`@fabric/core`): seal, verify and re-grade them, and
   re-run an exam capsule on its own model.

Both packages build to JavaScript with type declarations and install from the tarball
`pnpm pack` makes (README, *Packages*); `pnpm pack-check` proves this in an empty project.

## Limitations

- **Format.** Only Open Agentic Web manifests and networks are inspected. Other agent
  formats need their own inspection and are not supported.
- **Runtimes.** Two adapters exist: the official runtime in a browser page, and FABRIC's own
  engine. Any other runtime needs an adapter written for it. Neither runtime offers MCP
  tools, resumes a run, or runs another origin's network.
- **Cancellation.** The official runtime cannot cancel a turn, so a timeout there is
  `OUTCOME_UNKNOWN`, not `CANCELLED`.
- **Delivery.** Operations are at-least-once for reads and at-most-once or idempotent for
  writes. Exactly-once execution is never claimed.
- **Truth.** No part of FABRIC decides that a result is true. Fixed code checks what it was
  written to check; anything else needs an independent oracle or a person.
- **Distribution.** The packages are JavaScript only, `private`, and not published to a
  registry. TypeScript callers need the `DOM` library for the `fetch` and `Response` types.
  There is no service or command line for `@fabric/exec`; the bench scripts are the Node
  entry points in this repo.
- **Signing.** The site signs receipts with one key per browser. There is no key directory,
  so trusting a key is the reader's decision. Capsules and passports are not signed.
- **Measurements.** Results in the README come from made-up shop data and few runs.
