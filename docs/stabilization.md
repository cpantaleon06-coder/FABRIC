# Stabilization report

Phase: feature freeze and engineering stabilization (2026-12-27). No features, subsystems or
dependencies were added. Base: commit `4bc9f8d`. This is a record of that
phase; `docs/architecture.md` describes the current state.

## 1. Engineering audit

Severity: critical (security), high (integrity or a misleading verification result), medium
(reliability), low (maintainability or documented limits).

| ID | Severity | Component | Finding | Correction |
| --- | --- | --- | --- | --- |
| S1 | Critical | `packages/exec/src/direct-runtime.ts` | fabric-direct ran a network from any origin. With no router of the visitor's own (the default), it used the router named in that origin's manifest, so another site could choose where the visitor's key was sent. | Refuse any network whose origin is not the runtime's own. Fixed, regression test. |
| S2 | Critical | `packages/exec/src/browser-runtime.ts` | oaw-browser refused another origin's network only when its manifest listed no `allowed_peers`. A foreign manifest with any peer passed, and the official runtime would then load that origin's actions module into this page, next to the visitor's key. | Refuse every other origin, as the code comment and the docs already said. Fixed, regression test. |
| R1 | High | `packages/exec/src/reliability.ts` | A non-idempotent write that failed with an unclassified error was recorded as failed and could be run again, which breaks the documented at-most-once semantics. | Record it as an unknown outcome (`UNKNOWN_OUTCOME`), so it needs reconciliation. Fixed, regression test. |
| V1 | High | `packages/exec/src/verify.ts` | The deterministic stage reported `ok: true` when no validator could decide (all CANNOT CHECK), and the receipt listed it under `passed`. With one pass and one CANNOT CHECK on a claim, the status was DETERMINISTICALLY_VERIFIED. | The stage passes only when every validator passed; that mixed case is PARTIALLY_VERIFIED. Fixed, regression test. |
| E1 | Medium | `packages/exec/src/errors.ts` | `fabricError` threw when a caught error carried a code that is not Fabric's (a DOMException's number, a Node code), so the lifecycle lost the run instead of recording it. | Unknown codes become EXECUTION_ERROR. Fixed, regression tests (unit and lifecycle). |
| C1 | Medium | `packages/exec/src/state.ts` | `canResume` threw on an invalid checkpoint instead of returning its reasons. | Return the validation errors. Fixed, regression test. |
| D1 | Medium | `packages/exec/src/inspect.ts` | A manifest that is JSON but not an object (`null`) threw a TypeError, reported by discovery as unreadable with an unclear reason. | Report it as a validation error of a read manifest. Fixed, regression test. |
| D2 | Low | `packages/exec/src/inspect.ts` | A manifest that is not JSON gave only the parser's message. | The reason now names the file and says it is not JSON. Fixed, regression test. |
| D3 | Medium | `packages/exec/src/inspect.ts` | One malformed network (`tools: 5`, `tools: [null]`) made the runtime's validator throw and failed the whole inspection, hiding the valid networks. | The error belongs to that network; the others are still inspected. Fixed, regression test. |
| T1 | Low | `package.json` (typecheck) | `pnpm typecheck` covers `apps/web` and `packages/exec` (and, through imports, most of `packages/core`), but not `packages/core/src/cli.ts` or `bench/src`. Checking them needs Node's type definitions, which are not installed. | Not changed: it would add a dependency (`@types/node`). Recommended after the hackathon. |
| L1 | Low | `packages/exec/src/verify.ts` | A human approval moves the status to HUMAN_APPROVED; a rejection is shown in the human stage but does not change the status. | Not changed: it would add a status. The human stage and the receipt's `failed` list show the rejection. |
| L2 | Low | `packages/exec/src/verify.ts` | An `agent` oracle that refutes a claim is listed in the stage detail but the claim's independent column says "not available", because another model never counts as verification. | Not changed: by design; the detail line shows it. |
| L3 | Low | `apps/web/src/CapsulePanel.tsx` | Repair offers the agents of the manifest's first network, whatever network the capsule names. Both published networks have the same agents, so it has no effect today. | Not changed. |
| L4 | Low | `scripts/serve_site.mjs` | The local server is for development and tests; production headers depend on the host chosen. | Not changed; check headers when hosting. |

Earlier in this session, commit `4bc9f8d` fixed a capsule with no answer that re-graded as FAIL,
a partial result missing from the log, receipt signing failures losing a run, a signing key race,
a blocked storage upgrade hanging, and re-importing the same file.

## 2. Change log

| File | Change |
| --- | --- |
| `packages/exec/src/direct-runtime.ts` | S1: refuse other origins in `validate`. |
| `packages/exec/src/browser-runtime.ts` | S2: refuse other origins in `validate`, with no exception for `allowed_peers`. |
| `packages/exec/src/reliability.ts` | R1: an unclassified non-idempotent write failure is an unknown outcome. |
| `packages/exec/src/verify.ts` | V1: deterministic stage verdict; status consistent with it. |
| `packages/exec/src/errors.ts` | E1: normalize unknown error codes. |
| `packages/exec/src/state.ts` | C1: `canResume` returns reasons for an invalid checkpoint. |
| `packages/exec/src/inspect.ts` | D1, D2, D3: malformed manifests and networks are reported, not thrown; the manifest hash is over the document as fetched. |
| `packages/exec/test/*.test.ts` | 7 new regression tests and one new assertion in an existing test (below). |
| `docs/exec.md`, `docs/discovery.md` | Origins each runtime runs, retry semantics, deterministic stage rule, malformed documents. |

Architecture: unchanged. No module was added, merged or removed. Dependencies: none added or
removed.

## 3. Test report

All results below were produced by running the commands in this repository on 2026-12-27.

| Suite | Baseline (before) | Final (after) |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | up to date | up to date |
| Unit: `packages/core` | 34 passed | 34 passed |
| Unit: `packages/exec` | 45 passed | 52 passed |
| Unit and integration: `bench` (official runtime in Node) | 9 passed | 9 passed |
| `pnpm typecheck` | 0 errors | 0 errors |
| `pnpm build` | built | built |
| `pnpm check` (official checker, both sites) | PASS, PASS | PASS, PASS |
| E2E `link.e2e.mjs` (two Docker sites) | 14 of 14 | 14 of 14 |
| E2E `capsule.e2e.mjs` | 24 of 24 | 24 of 24 |
| E2E `exec.e2e.mjs` | 19 of 19 | 19 of 19 |

Failed: none. Lint: no linter is configured in the repository, so none was run.

Regression tests added, each confirmed to fail without its fix and to pass with it:

1. fabric-direct never runs another origin's network (S1).
2. oaw-browser never runs another origin's network, even with allowed peers (S2).
3. An unclassified write failure is never repeated blindly (R1).
4. Validators that cannot decide do not make a passed deterministic stage (V1).
5. Error reports survive a foreign error code (E1).
6. A lifecycle that meets such an error still records a failed run (E1).
7. `canResume` returns reasons for an invalid checkpoint (C1), an assertion added to the checkpoint test.
8. Malformed manifests and networks are reported, and valid networks kept (D1, D2, D3).

Unavailable or not run:

- The official checker's real model request: no key is given to it, as before.
- `pnpm engines`, `pnpm bench`, `pnpm credit`, `pnpm team` with a real model: not re-run in this
  phase (they spend provider quota). The engine code they use is covered by the unit tests above
  with a scripted provider.
- A test in a clean browser on a hosted site: the sites are not hosted yet.

## 4. Reliability assessment

| Area | Assessment | Evidence |
| --- | --- | --- |
| Core stability | Good | 34 core tests; capsule seal, re-grade, ledger, passport and teams covered. |
| Runtime reliability | Good for what is offered | Timeouts, cancellation (fabric-direct), no key, busy provider, failed actions, step limits, artifact change before and during a run, and a runtime that reports a status its log does not show are all tested. Neither runtime can resume. |
| Verification correctness | Good after V1 | Each stage reports pass, fail or no verdict; inconclusive, contested, refuted and undecided cases are tested and never shown as passed. |
| Capsule integrity | Good | Digest over canonical JSON; edits after sealing are detected; runs with no answer stay CANNOT CHECK. Capsules are not signed. |
| Receipt consistency | Good | Hash chain, status and payload consistency, evidence references, and ECDSA signatures are tested, including recomputed hashes, swapped keys and malformed signatures. Integrity is not correctness: a consistent, signed receipt says who issued it and that it was not changed, not that the answer is true. |
| Discovery reliability | Good after D1 to D3 | Malformed manifests and networks, declined origins, missing passports and other exam versions are tested. |
| Integration quality | Good locally | Both sites pass the official checker; three end-to-end suites pass on two Docker containers. Not yet tested on a hosted site. |

## 5. Remaining risks

| Risk | Severity | Impact on the demonstration |
| --- | --- | --- |
| The sites are not hosted. The submission needs a public URL. Before hosting, the partner's local address must be replaced (network, manifest, `site-actions.js`) and the passport regenerated with the hosted URL. | High | Blocks submission; a local demonstration works. |
| No screenshots, video or video script yet. | High | Required for submission. |
| How judges reach a model at no cost is still an open decision. | High | Judges bring their own key today. |
| Child team result not measured (the last run hit HTTP 429 quota). | Medium | The README says it is not measured. |
| Costs for the models used are not known (`null` in capsules). | Low | Shown as not known. |
| Neither runtime offers MCP. | Low | Networks with MCP are refused before running. |
| On oaw-browser, a change to the actions module that is undone between the two hash checks is not detected. | Low | Documented; fabric-direct has no such window. |
| `cli.ts` and `bench` are not type-checked (T1). | Low | Covered by tests, not by the type checker. |
| Capsules and the passport are not signed; receipt keys are per browser, with no published key directory. | Low | Documented: a signature names a key, not a person. |

## 6. Readiness assessment

- **Local demonstration: ready.** Every suite above passes, both sites pass the official checker,
  and the corrected defects have regression tests.
- **Submission: not ready.** Hosting, the public URL, the screenshots and the narrated video are
  still to do, and the no-cost model access for judges is undecided. None of these is a code
  defect; all are required by the challenge.
