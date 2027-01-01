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
| Browser runtime | `vendor/agentic-web/runtime/` (copied to each site's `/runtime/` at build) | The official Open Agentic Web runtime, vendored once and unchanged (commit and provenance in `SOURCE.md`). It runs networks in a site's page and asks for consent before each partner call. FABRIC never edits it. |
| Command | `packages/cli` (`@fabric/cli`) | The `fabric` command: serves the workspace on the visitor's computer, keeps the shared task board in the project's folder, and records checks as capsules. It uses `@fabric/core`. |
| Team harness | `packages/harness` | Complementary. The agents that share a goal and remember, in Python, run by `fabric open` on the visitor's computer (`docs/design/harness.md`). |
| Second reader | `packages/verify-python` | Checks a receipt's signature and content with other code, in Python. |
| Applications | `apps/web/src`, `apps/partner` | Demonstrations. The web app renders what the packages return (*Run and verify*, *Find agents*, capsules, ledger, passport); it holds the page's consent gate (`gate.ts`), and the workspaces, with their signing keys and saved runs, in IndexedDB. The partner is a second site on its own origin. |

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

`docs/design/exec.md` describes each step; `docs/design/discovery.md` describes discovery.

### What stays outside it

- The runtime's engine. `browserRuntime` takes a `createEngine` function, so the caller
  supplies the official runtime (the web app loads it from the site). `directRuntime` is
  FABRIC's own small engine for a site's own networks.
- Policy decisions that belong to a person: the consent card (runtime), the page's origin
  gate (app), and the human review recorded in a receipt (app form, package record).
- Keys. The visitor's model key stays in the browser, in the runtime's own storage; each
  workspace's signing key lives in the app's IndexedDB and is not exportable.
- Workspaces and saved runs. The packages store nothing and do not know about them
  (`docs/use/workspaces.md`).

## Applications

The official submission is `apps/web`; how it is deployed and checked is in
`docs/operate/deployment.md`.

| Part | Responsibility | What it is not |
| --- | --- | --- |
| `apps/web` | The primary FABRIC application, for the hackathon submission. It shows discovery, inspection, compatibility, execution, verification, capsules and receipts. It is also an agent site, **Kestrel Parts**, so there is a network to run on the same page. | A product of its own: the shop is a demonstration environment. |
| `apps/partner` | **Ostrava Belts**, an independent agent site on its own origin. It shows interaction between separately published agent sites, with consent and origin isolation. | A second FABRIC product, or part of FABRIC. |
| `apps/web/model-service.js` | The hosted main site's model service: the only server code. It passes a visitor's model calls to Cloudflare Workers AI, with limits, so no key is needed. A local copy runs without it. | A place that stores chats, results or keys, or that decides a verdict. |
| `packages/exec` | The reusable execution-assurance component. It imports no application code. In the repo it reads the official runtime's parser and validator from `vendor/agentic-web/runtime/` (third-party files, unchanged); the packed build carries its own copy. | Tied to the demo: it inspects any site that publishes an Open Agentic Web manifest. |
| `packages/core` | Work capsules, exams graded by fixed code, passports, teams, credit and the ledger. | The execution record: that is the receipt, in `@fabric/exec`. |
| `packages/cli` | The installed command and its task board (`docs/use/cli.md`). | A server for a team: it listens on one computer, and a team shares the board through git. |
| `packages/harness` | The team of agents: delegation, memory, jobs and their log. | Part of the hosted site, or a check of what the agents answer. |
| `packages/verify-python` | The second reader for receipts. | A replacement for the check in `@fabric/exec`. |
| `tests/bench` | Experiment and benchmark scripts (Node): model comparison, credit, child teams, two engines, discovery of the public list. | An application, or the `fabric_bench` network. The network only shares the word. |
| `tests/e2e`, `scripts` | Browser checks; and, by folder, how packages are built, how everything is checked, and how the two sites are prepared. | Part of what is shipped. |

## Runtime UI and application UI

The page has two user interfaces, owned by different parties.

| Part | Owner | Responsibilities | State it owns |
| --- | --- | --- | --- |
| `vendor/agentic-web/runtime/ui.js` (about 104 KB, 1,896 lines) | agentic-web, unchanged (FABRIC has no edits; `pnpm check` compares it with upstream) | The assistant: chat, agents panel, AI model settings (providers, key, Otari and OpenRouter connect buttons), consent cards for partner calls, CRUSE forms and tables, confirmation dialogs, link prompts, the "Private to you" note, accessibility labels | The page's `Engine` and its settings: key, router, model. Saving the settings reloads the page. |
| `apps/web/src/main.tsx` | FABRIC | Page layout; boots the runtime once into four slots (`data-ns-slot` header, chat, agents, settings) | The booted engine, as a reference, and the status line |
| `Quick.tsx`, `Explain.tsx`, `Discovery.tsx`, `Passport.tsx`, `CapsulePanel.tsx`, `Ledger.tsx`, `Workbench.tsx`, `AgentDesk.tsx`, `Team.tsx` | FABRIC | First screen and its explanation, discovery, passport, capsules, ledger, run and verify, web agent handoffs, agent team | Their own React state and IndexedDB (`store.ts`); every read of another origin goes through `gate.ts` |
| `Studio.tsx`, `Board.tsx` | FABRIC | The workspace: drafts and the shared task board | Drafts in IndexedDB. The board is read from `fabric open`; the page never runs a command |
| `packages/exec`, `packages/core` | FABRIC | Inspection, compatibility, lifecycle, verification, receipts; exams, grading, capsules | None of the page's state: the UI passes inputs in and renders what they return |

Where the two meet, and nowhere else:

- `boot()` from `runtime/index.js`, called once by `main.tsx`.
- Reads of the booted engine's public fields: `byokKey`, `routerOverride` and
  `modelOverride` (Workbench, re-run), `mockLLM` (status line) and `publisherFundedLLM`
  (status line, Workbench, re-run: without a key, a run may start only when it is true).
  Nothing in `apps/web/src` writes them.
- New `Engine` instances from `runtime/engine.js` for each Workbench run and each
  re-run, with the visitor's settings copied in. `packages/exec` and `packages/core` set
  `onConsent` on those instances only, never on the chat's engine, so the chat's consent
  card is not replaced. A Workbench run asks for consent with the browser's own dialog.
- The `Engine` API (`loadTop`, `runTurn`, `trace`, `onConsent`) in `packages/exec`
  (`browser-runtime.ts`) and `packages/core` (`run.ts`).

No FABRIC logic lives in the runtime UI, and the runtime UI imports nothing from FABRIC.
`ui.js` is large because it holds the runtime's whole visitor interface, which upstream
keeps in one module; splitting it would mean editing third-party code that FABRIC
publishes unchanged, so it stays as it is.

Maintenance risks, and what covers them:

- The app loads the runtime by URL, so TypeScript does not check the engine fields and
  methods it uses. A runtime update that renamed one would break the page, not the build.
  `tests/e2e/link.e2e.mjs` and `tests/e2e/exec.e2e.mjs` boot the page and run the Workbench, and
  `pnpm check` runs the official checker, so such a break fails CI.
- The Workbench and re-run read the key when they start; they rely on the settings panel
  reloading the page after a change, as the runtime does today.

## The demonstration

Three networks, one story. They keep their names and logic; each shows a different part of
the same execution-assurance layer.

| Network | Site | What it shows |
| --- | --- | --- |
| `fabric_bench` | Kestrel Parts (`apps/web`) | The main network. Inspection finds its site actions and its partner, so it needs `http.origin` on top of `network.execute` and `site.actions`. On the official runtime it runs with restrictions: the partner must be in `allowed_peers`, and the visitor agrees on a consent card (once, or always for that partner) before it is contacted. Fabric's own engine reports it as `INCOMPATIBLE` instead of running it. The exams run on this network. |
| `fabric_desk` | Kestrel Parts (`apps/web`) | The same assistant without the partner call: a second capability profile. `pnpm networks` makes its file from `fabric_bench`, and a test fails if the two drift apart. Both runtimes can run it, so the compatibility matrix shows the difference between the two networks and between the two runtimes. |
| `kestrel_finance`, `kestrel_legal`, `kestrel_research` | Kestrel Parts (`apps/web`) | The specialists of the agent team, one agent each with only the tools of its task (`docs/design/team.md`). `pnpm networks` makes them too |
| `ostrava_belts` | Ostrava Belts (`apps/partner`) | The independent partner. It supplies the lead-time capability through its own action, which runs in its own bridge frame on its own origin. It never sees the visitor's chat, the main site's instructions or the key. Seen from Kestrel Parts, its network is another origin's, so both runtimes refuse to run it there (`ORIGIN_BLOCKED`): it is reached as a partner. |

The first screen (`Quick.tsx`) runs one exam and words its result plainly. An exam's rule grades only the
answer, so the screen also reads from the run's record whether the site action that the question needs was
used: a right answer without it is shown as a possible guess. The exam's verdict does not change.
The explanations below it (`Explain.tsx`) use the same code: the exam's rule, the capsule's seal and a
re-run of a real capsule (`example.capsule.json`, from this project's bench). The other tools stay
closed (`Tool.tsx`). The whole story, step by step:

1. **Find** a site and read what it publishes, each other origin only after you allow it.
2. **Inspect** a network in *Run and verify*: hashes, agents, site tools, partners.
3. **Check compatibility**: `fabric_bench` needs the partner, so one runtime runs it under
   restrictions and the other reports that it cannot; `fabric_desk` runs on both.
4. **Run** supported work, on the model the site pays for or on yours. A partner call waits for your consent on a card.
5. **Verify** the result in six stages, each claim with its own label, and keep a signed
   receipt that someone else can check.
6. **Exchange work** as capsules: re-grade, re-run, repair, ledger and passport.

## Data, kept apart

| Kind | Where | What it is |
| --- | --- | --- |
| Synthetic demonstration data | `apps/web/public/site-actions.js` (parts, documents, customers, including a fake token that tests the sensitive-field rule), `apps/partner/shop-data.js` (lead times) | Made up. Kestrel Parts and Ostrava Belts are not real businesses. The data exists so that exams can be graded by code. |
| Demonstration networks | `fabric_bench.network.json`, `fabric_desk.network.json`, `ostrava_belts.network.json` | Ordinary Open Agentic Web networks over that data. Their addresses are local until hosting. |
| Benchmarking reference data | `tests/bench/prices.json` | Provider prices as read on the date in each note, used to estimate cost. Not product data; check the provider before relying on them. |
| Experimental results | `tests/bench/results/` (not in the repository), the README's *Results so far*, `agent-facts.json` | Measurements on the synthetic data, with few runs. |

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
`pnpm pack` makes (README, *What it does*); `pnpm pack-check` proves this in an empty project.

## Limitations

- **Format.** Only Open Agentic Web manifests and networks are inspected. Other agent
  formats need their own inspection and are not supported.
- **Runtimes.** Two adapters exist: the official runtime in a browser page, and FABRIC's own
  engine. Any other runtime needs an adapter written for it. Neither runtime offers MCP
  tools, resumes a run, or runs another origin's network.
- **Cancellation.** The official runtime cannot cancel a turn, so a timeout there is
  `OUTCOME_UNKNOWN`, not `CANCELLED`. On FABRIC's own engine it is `CANCELLED` only when the
  turn is known to have ended.
- **Delivery.** Operations are at-least-once for reads and at-most-once or idempotent for
  writes. Exactly-once execution is never claimed.
- **Truth.** No part of FABRIC decides that a result is true. Fixed code checks what it was
  written to check; anything else needs an independent oracle or a person.
- **Distribution.** The packages are JavaScript with type declarations, `private`, and not
  published to a registry. TypeScript callers need the `DOM` library for the `fetch` and `Response` types.
  There is no service or command line for `@fabric/exec`; the bench scripts are the Node
  entry points in this repo.
- **Signing.** The site signs receipts with one key per workspace. There is no key directory,
  so trusting a key is the reader's decision. Capsules and passports are not signed.
- **Reviews.** A person's rejection is shown in the human stage and in the receipt's `failed`
  list, but it does not change the status.
- **Type checks** cover the site and the two packages, not the capsule CLI or `tests/bench/`.
- **Measurements.** Results in the README come from made-up shop data and few runs.
