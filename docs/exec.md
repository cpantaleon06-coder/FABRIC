# Portable execution and result verification (`@fabric/exec`)

`packages/exec` runs Open Agentic Web networks through a runtime contract and works out what
their results can legitimately claim. It uses the official runtime and the official manifest
and network formats; it adds no agent format or protocol of its own. The site's *Run and
verify* section only renders what these functions return.

## Lifecycle

`runLifecycle()` does all of this under one execution id. Every step writes to a
hash-chained event log, and a failure at any step still produces a result and a receipt.

1. Discovery (`docs/discovery.md`) finds a site's `agent-manifest.json`.
2. `inspectArtifact(manifestUrl)` fetches the manifest, each network definition,
   `links.json` and the actions module. Networks are parsed (HOCON or JSON) and validated by
   the official runtime's own `hocon.js` and `kernel.js`, with published links merged first,
   as the runtime does. It records origins, partners and MCP servers, and hashes everything
   with SHA-256 over canonical JSON. It never runs the module; when the module cannot be read
   (usual for another origin), it says so, and the browser adapter refuses to run.
3. `requirementsOf()` turns the network into structured capability requirements.
4. `evaluateCompatibility()` compares those requirements with a runtime's offers. The
   outcome is `COMPATIBLE`, `COMPATIBLE_WITH_RESTRICTIONS`, `INCOMPATIBLE` or `UNKNOWN`,
   with what is missing, restricted or unknown, and the security implications.
   `compatibilityReport()` writes it as text.
5. `createEnvelope()` builds the execution envelope: ids, pinned version and hashes,
   runtime, capabilities, schemas, constraints, timeout, limits, policies, origin and
   expiry. `validateEnvelope()` refuses any field that could hold a key, password, token,
   history or reasoning, and any known secret value.
6. The runtime adapter prepares and runs the network. The browser adapter fetches the
   artifact again first, and stops with `ARTIFACT_CHANGED` if any hash moved. It serves
   the inspected network document to the runtime, so the run uses exactly what was
   inspected.
7. `verifyResult()` runs the six verification stages, then `buildReceipt()` writes the
   receipt.

## Runtimes

`RuntimeAdapter` exposes `inspect`, `getCapabilities`, `validate`, `prepare`,
`execute`, `cancel`, `getExecutionStatus` and `health`. A runtime is added by registering
an adapter in `RuntimeRegistry`; the orchestration code does not change.

The only runtime is `oaw-browser`, which wraps the official runtime without modifying it.
It offers `browser.execute`, plus `http.origin` restricted to the site's `allowed_peers`
with consent before each call. It does **not** offer cancellation or resume, because the
official runtime has neither, so `cancel()` says so and `canResume()` refuses with
reasons. Another origin's network is not imported into the page: it runs on its own site,
reached as a partner. No second runtime is claimed; the tests add a scripted adapter only
to exercise the contract.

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
  - Each result names its semantics: at-least-once for reads, idempotent effect, or
    at-most-once. Fabric never claims exactly-once.
- **Timeout:** a turn that times out is `OUTCOME_UNKNOWN`, since the runtime cannot cancel
  it.

## Verification

| Stage | What it checks |
| --- | --- |
| 1. Structural | The result matches `fabric.result/1`. |
| 2. Execution | The log exists and its chain holds. Envelope, runtime and network hash match. State transitions are legal. The final state equals the reported status. No operation is left pending. The payload hash matches. A payload alone never means success. |
| 3. Provenance | Each source is recorded as declared by the agent, retrieved by the runtime, inspected now, or independently verified. Unreachable sources are never marked confirmed. |
| 4. Deterministic | Pluggable validators: JSON Schema, required fields, numeric ranges, invariants and cross-field rules, referential integrity, execution conditions, and Fabric's exam grading. Each record has an id, version, input reference, result, reason and time. |
| 5. Independent | Pluggable oracles: code, authoritative source, agent, human, domain. An `agent` oracle's agreement is recorded as agreement only, never as proof. With no oracle, the stage says verification was not performed. |
| 6. Human | `APPROVED`, `REJECTED`, `NEEDS_REVISION` or `NOT_REVIEWED`, kept apart from the technical status. |

The status follows `VERIFICATION_TRANSITIONS` and cannot skip a stage. Each claim gets
its own label:

- `VERIFIED`: fixed code passed and an independent check confirmed.
- `PARTIALLY VERIFIED`: only one of the two.
- `UNVERIFIED`: no check covers the claim.
- `INCONCLUSIVE`: an independent check could not decide.
- `FAILED`: a check rejected the claim.

## Evidence and receipts

The event log is a SHA-256 hash chain over canonical events. It detects edits, removals
and reordering. It is **not** tamper-proof: whoever holds the log can rebuild the chain.
Receipts are unsigned (`signature: null`). `verifyReceipt()` accepts a signature verifier
for later integration with a signing system.

`verifyReceipt()` finds:

- missing or reordered events, and broken chains;
- artifact hash mismatches;
- inconsistent statuses;
- payloads that do not match their reference;
- evidence that cites events not in the log;
- invalid signatures.

A consistent receipt does not show that the result is true.

## Errors

`FabricError` has a code, category, description (scrubbed of secrets), origin, execution
id, time, recoverability, retryability, evidence and a machine-readable recovery action.
All twenty codes from the spec are defined in `ERROR_CODES`.

## Tests

- `packages/exec/test`: the units, the whole pipeline on a scripted adapter, and
  tampering.
- `bench/test/exec.test.ts`: the whole lifecycle on the official runtime in Node.
- `e2e/exec.e2e.mjs`: the workbench in a real browser.

## Limits

- MCP tools are detected but not offered: the browser runtime's MCP path has no test here.
- The change check runs just before the run. A change between that check and the
  runtime loading the actions module is not caught.
