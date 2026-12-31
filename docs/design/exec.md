# Portable execution and result verification (`@fabric/exec`)

`@fabric/exec` is FABRIC's execution-assurance component (`docs/design/architecture.md` sets out
the boundaries and the guarantees). It runs Open Agentic Web networks through a runtime
contract and works out what their results can legitimately claim. It uses the official runtime and the official manifest
and network formats; it adds no agent format or protocol of its own. The site's *Run and
verify* section only renders what these functions return.

Outside this repo, install the tarball that `pnpm pack` makes in `packages/core` and in
`packages/exec` (see the README). The packed `@fabric/exec` bundles the runtime's
`hocon.js`, `kernel.js`, `remote.js` and the files they import, unchanged; `pnpm pack-check`
proves the pair installs and works in an empty project.

## Lifecycle

`runLifecycle()` does all of this under one execution id. Every step writes to a
hash-chained event log, and a failure at any step still produces a result and a receipt.

1. Discovery (`docs/design/discovery.md`) finds a site's `agent-manifest.json`.
2. `inspectArtifact(manifestUrl)` fetches the manifest, each network definition,
   `links.json` and the actions module. Networks are parsed (HOCON or JSON) and validated by
   the official runtime's own `hocon.js` and `kernel.js`, with published links merged first,
   as the runtime does. It records origins, partners and MCP servers, and hashes everything
   with SHA-256 over canonical JSON. It never runs the module; when the module cannot be read
   (usual for another origin), it says so, and both adapters refuse to run. A manifest that
   is not an object, or a network the runtime's validator cannot read, is reported as that
   document's validation error; the other networks are still inspected.
   Every file is fetched again each time, with a conditional request where the browser has
   a stored copy. When all of them are byte for byte the same as last time, the earlier
   parsing, validation and hashes are reused; a single different byte works everything out
   again. Nothing runs from the cache alone.
3. `requirementsOf()` turns the network into structured capability requirements:
   `network.execute` always, for the network's own origin (each runtime runs only the
   networks of its own site, so another origin's network is `INCOMPATIBLE` and its run
   stops with `ORIGIN_BLOCKED`), `site.actions` when it calls the site's own actions,
   `http.origin` for partners and `mcp.tool` for MCP servers.
4. `evaluateCompatibility()` compares those requirements with a runtime's offers. The
   outcome is `COMPATIBLE`, `COMPATIBLE_WITH_RESTRICTIONS`, `INCOMPATIBLE` or `UNKNOWN`,
   with what is missing, restricted or unknown, and the security implications. An offer
   limited to `allowed_peers` is checked against the site's origin and its `allowed_peers`:
   a partner outside them makes the network `INCOMPATIBLE`, and without the peers the
   outcome is `UNKNOWN`. `compatibilityReport()` writes it as text.
5. `createEnvelope()` builds the execution envelope: ids, pinned version and hashes,
   runtime, capabilities, schemas, constraints, timeout, limits, policies, origin and
   expiry. `validateEnvelope()` refuses any field that could hold a key, password, token,
   history or reasoning, and any known secret value.
6. The runtime adapter prepares and runs the network on the network document as inspected.
   The official runtime adapter checks the manifest at compile time and serves the chosen
   network at a temporary URL scoped to that engine. Concurrent runs have independent
   network documents, including when they select the same published URL.
   The log decides the outcome: if the runtime reports a status its log does not end in,
   the run gets `INTEGRITY_MISMATCH`, and a log left open becomes `OUTCOME_UNKNOWN`.
7. `verifyResult()` runs the six verification stages, then `buildReceipt()` writes the
   receipt.

## Runtimes

`RuntimeAdapter` exposes `inspect`, `getCapabilities`, `validate`, `prepare`,
`execute`, `cancel`, `getExecutionStatus` and `health`. A runtime is added by registering
an adapter in `RuntimeRegistry`; the orchestration code does not change.

Two runtimes are registered, with different engines:

| | `oaw-browser` | `fabric-direct` |
| --- | --- | --- |
| Engine | The official runtime, unmodified | Fabric's own (`direct-runtime.ts`): agents as tools and site actions in a plain OpenAI-compatible tool loop |
| Runs in | The page of the site that publishes the network | Any JavaScript environment: the page, or Node (`pnpm engines`) |
| Origins it runs | Only the networks of the page's own origin | Only the networks of the origin it was created for |
| `network.execute` | Yes | Yes, restricted: its prompts and loop differ from the official runtime's |
| `site.actions` | Loaded by the runtime from the site. Fabric checks the module hash before and after the run | Imported from the exact bytes whose hash the inspection recorded |
| `http.origin` | Restricted to `allowed_peers`, with consent before each call | Not offered |
| `mcp.tool` | Not offered (untested) | Not offered |
| Cancellation | No: a turn that times out or is cancelled is `OUTCOME_UNKNOWN`. It gets no consent afterwards | Yes: it aborts the model call in flight and starts nothing more. `CANCELLED` once the turn has ended; `OUTCOME_UNKNOWN` when it has not within 250 ms, such as a site action that ignores the signal |
| Model call limit | Not offered: an envelope with `max_model_calls` is refused | The envelope's `max_model_calls` |

Compatibility decides which runtime can run which network. The site publishes
`fabric_bench`, which calls a partner, and `fabric_desk`, the same assistant without the
partner. `fabric-direct` refuses `fabric_bench` (it needs `http.origin`) and runs
`fabric_desk`. *Run and verify* shows this as a matrix and lets the visitor pick both.
Neither runtime resumes, so `canResume()` refuses with reasons. Another origin's network is
not imported into the page: it runs on its own site, reached as a partner.

## Execution state and retries

- **States:** `NOT_STARTED`, `RUNNING`, `PAUSED`, `INTERRUPTED`, `RECOVERABLE`,
  `PARTIALLY_COMPLETED`, `COMPLETED`, `FAILED`, `CANCELLED`, `OUTCOME_UNKNOWN`. Legal
  transitions are listed in `TRANSITIONS`.
- **Checkpoints:** schema version 1. They hold operations and references, never
  conversation or reasoning.
- **Retries:** `runOperation()` takes an idempotency key.
  - A confirmed key returns its first result (`DUPLICATE_OPERATION`).
  - A key with an unknown outcome is not run again without a `reconcile` function.
  - Reads retry with exponential backoff; writes do not retry unless they are idempotent.
  - A write that is not idempotent and fails without an `OperationError` saying how is
    recorded as an unknown outcome, because the failure may have come after its effect.
  - Each result names its semantics: at-least-once for reads, idempotent effect, or
    at-most-once. Fabric never claims exactly-once.
- **Timeout and cancellation:** reaching a timeout shows only that Fabric stopped waiting.
  The run is `CANCELLED` when the turn is known to have ended, and `OUTCOME_UNKNOWN`
  otherwise; the operation left running is recorded with outcome `unknown`. What a turn does
  after its run was recorded cannot change the result, the log or the receipt.
- `runLifecycle({ signal })` cancels a run at any stage. It reaches the reads, the runtime
  and the verifiers, and the run still ends with a record.

## Limits

`LIMITS` in `limits.ts` holds the defaults. A limit that is reached is always written in the
record.

| Limit | Default | When it is reached |
| --- | --- | --- |
| Run time | 120 s (`timeoutMs`) | `TIMEOUT` error; status as above |
| Model calls per run | None (`maxModelCalls`, on `fabric-direct`) | `BUDGET_EXCEEDED`, run `FAILED` |
| Steps per agent, agent depth | 12 or the network's `max_steps`; 5 | `BUDGET_EXCEEDED`, run `FAILED` |
| One response (manifest, network, module, model reply, cited source) | 16 MB | The read fails and says so. A cited source is recorded as answered and not inspected |
| One read, one verifier | 120 s (`verifierLimits.timeoutMs` for verifiers; none for a `human` oracle) | The read fails; a validator is `CANNOT CHECK`, an oracle `failed` |
| Verifiers or cited sources at once | 4 (`verifierLimits.concurrency` for verifiers) | The rest wait |

The size limit covers what Fabric reads. The official runtime reads its own model replies and
files, with no limit from Fabric. A read's 120 s include the time a visitor takes to answer
the page's question about that origin; the answer is kept, so inspecting again works.

## Verification

| Stage | What it checks |
| --- | --- |
| 1. Structural | The result matches `fabric.result/1`. |
| 2. Execution | The log exists and its chain holds. Envelope, runtime and network hash match. State transitions are legal. The final state equals the reported status. No operation is left pending. The payload hash matches. A payload alone never means success. |
| 3. Provenance | Each source is recorded as declared by the agent, retrieved by the runtime, inspected now, or independently verified. Unreachable sources are never marked confirmed. |
| 4. Deterministic | Pluggable validators: JSON Schema, required fields, numeric ranges, invariants and cross-field rules, referential integrity, execution conditions, and Fabric's exam grading. Each record has an id, version, input reference, result, reason and time. The stage passes only when every validator passed; a FAIL fails it, and a CANNOT CHECK gives no verdict. With a CANNOT CHECK next to passes, the status is PARTIALLY_VERIFIED, never DETERMINISTICALLY_VERIFIED. |
| 5. Independent | Pluggable oracles: code, authoritative source, agent, human, domain. An `agent` oracle's agreement is recorded as agreement only, never as proof. With no oracle, the stage says verification was not performed. The stage passes only when every claim is confirmed; a refutation fails it, and anything else (inconclusive, contested) gives no verdict. |
| 6. Human | `APPROVED`, `REJECTED`, `NEEDS_REVISION` or `NOT_REVIEWED`, kept apart from the technical status. |

Validators run up to four at a time, and so do oracles; the stages themselves stay in order.
Records keep the order the verifiers were given in, and one that throws or hangs is only its
own record. Verifiers must not depend on each other. Those that share a rate limit name the
same `provider` and run one at a time, in order.

The status follows `VERIFICATION_TRANSITIONS` and cannot skip a stage. Each claim gets
its own label:

- `VERIFIED`: fixed code passed and an independent check confirmed.
- `PARTIALLY VERIFIED`: only one of the two.
- `UNVERIFIED`: no check covers the claim.
- `INCONCLUSIVE`: an independent check could not decide, or two independent checks
  disagree (`contested`). Fabric does not pick a side; a person decides.
- `FAILED`: a check rejected the claim.

## Evidence and receipts

The event log is a SHA-256 hash chain over canonical events. It detects edits, removals
and reordering. Writing it is sequential, because each event needs the hash before it.
Checking it hashes events together, because each one stores that hash. It is **not**
tamper-proof: whoever holds the log can rebuild the chain.
Hashes alone do not stop an editor who recomputes them, so receipts can be signed
(`signReceipt`, ECDSA P-256 with SHA-256, WebCrypto). The signature covers `receipt_hash`,
which covers the whole receipt, and carries the public key and its id (SHA-256 of the
key). `verifyReceipt(receipt, { trustedKeys })` checks the signature and names the signer's
key, and says whether it is one you trust. A valid signature names a key, not a person.
When the content no longer matches its hash, no signer is named: the key signed the original.
The site signs each receipt with the active workspace's own key, created on first use, kept
in IndexedDB and not exportable, and trusts only that key when it checks a receipt. It also
saves each run in the workspace as it goes (`docs/use/workspaces.md`); this package
stores nothing. Receipts from
`pnpm engines` are unsigned.

`verifyReceipt()` finds:

- missing or reordered events, and broken chains;
- artifact hash mismatches;
- inconsistent statuses;
- payloads that do not match their reference;
- evidence that cites events not in the log;
- invalid signatures, and a public key that does not match its key id.

A consistent receipt does not show that the result is true.

## Errors

`FabricError` has a code, category, description (scrubbed of secrets), origin, execution
id, time, recoverability, retryability, evidence and a machine-readable recovery action.
All twenty codes from the spec are defined in `ERROR_CODES`.

## Tests

- `packages/exec/test`: the units, the whole pipeline on a scripted adapter, tampering,
  signatures, `fabric-direct` on the site's files with a scripted provider, and adversarial
  cases: forged evidence, an artifact that changes before or during the run, a runtime that
  reports a status its log does not show, an operation left pending, a dropped connection,
  a verifier that contradicts the agent, two verifiers that disagree, and an inconclusive
  verifier.
- `packages/exec/test/limits.test.ts`: limits, cancellation at each stage, runs at the same
  time, the order and limit of parallel verifiers, the inspection cache, and canonical JSON
  that is byte for byte what it was.
- `tests/bench/test/exec.test.ts`: the whole lifecycle on the official runtime in Node.
- `tests/e2e/exec.e2e.mjs`: the workbench in a real browser, on both runtimes.

`pnpm perf` measures the engine against an earlier commit (`docs/results/performance.md`), and
`runLifecycle()` returns the milliseconds each stage took in `timings`, which are in no
result or receipt.

## Known limitations

- MCP tools are detected but neither runtime offers them: the official runtime's MCP path
  has no test here, and `fabric-direct` does not implement MCP.
- On `oaw-browser`, the official runtime imports the actions module itself, so Fabric
  cannot pin its bytes. It checks the hashes just before and just after the run; a change
  that is undone between the two checks is not caught. `fabric-direct` has no such window.
- `fabric-direct` follows the network format, not the official runtime's prompts, so the
  two engines can answer differently; `pnpm engines` measures how often they agree.

## Permission for one partner request (WEB-LM330)

Only the browser workbench exercise uses this policy. The default is interactive. The next run
can instead block the partner or preapprove the exact displayed request once for 60 seconds.
A grant is in memory, bound to one engine and one full partner URL. Revocation prevents unused
contact or invocation. It cannot recall an already transmitted request. The signed log records
mode and decision. No authorization extends to other runs, assistant chat, model costs or the
partner's internal actions. The browser is not a trusted server-side enforcement boundary.
