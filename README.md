# Fabric

**An open execution-assurance layer for the Agentic Web.**

Live: https://fabric-kestrel.pages.dev/ (partner site: https://ostrava-belts.pages.dev/)

FABRIC inspects published agent networks, evaluates runtime compatibility, enables controlled
execution and produces evidence-rich execution records that can be independently inspected
and verified.

When work is delegated to an agent network on another site or runtime, the receiver needs to
know: can it run here, what does it need and what restricts it, which artifact and version
ran, what happened, which evidence supports the result, was the record changed, and was
anything actually verified. FABRIC answers each question with its own recorded result. It
keeps artifact integrity, receipt authenticity, execution correctness, independent
verification and human approval apart, because they are different guarantees
(`docs/architecture.md`).

The component is `@fabric/exec`. It works on networks that sites already publish in the
[Open Agentic Web](https://github.com/cognizant-ai-labs/agentic-web) format and runs them on
the official runtime or on its own small engine; it does not replace anyone's agents or
orchestration. `@fabric/core` complements it with **work capsules**: a piece of agent work
with the check it must pass, which the receiver runs again on their own setup. Fixed code
decides PASS, FAIL or CANNOT CHECK; a model never decides.

Fabric is our entry for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/):
"It worked on my agent. Prove that it works on mine."

## What it does

Execution assurance (`@fabric/exec`, `docs/exec.md`):

| | What you get |
| --- | --- |
| **Run and verify** | Inspect a published network (hashes pinned), see which runtime can run it, run it on the official runtime or on Fabric's own engine, verify the result in six separate stages with a label per claim, and export a receipt signed by your workspace's key, which anyone can check against the key it names. See `docs/exec.md`. |
| **Discover** | Find agent sites (one URL or the challenge's public list), read their manifest, networks, partners and passport, and see which of their exams Fabric's fixed code can grade. Each other origin is read only after you allow it. Any site found opens in *Run and verify* for inspection; only a site's own networks run there, others are reached as partners. See `docs/discovery.md`. |
| **Workspaces** | Keep separate bodies of work in one browser, with no account: capsules, runs with their reports and receipts, picks and a signing key for each. Runs stay after a reload, and one cut short is shown as not finished. Export a workspace as a file and import it as a new one. This is not multi-tenant security. See `docs/local-workspace.md`. |

Work capsules and what is built on them (`@fabric/core`, `docs/capsules.md`):

| | What you get |
| --- | --- |
| **Check a capsule** | Import a capsule file in the site. See three columns: *Author says*, *Re-graded here* (the check's fixed code applied to the author's own output, no model, no cost) and *Your run* (the check run again on your model, with your key). |
| **Seal** | Each capsule carries a sha256 digest of its content. A capsule changed after it was written is flagged and not re-run. The seal shows a change; it is not a signature. |
| **Ledger** | Every capsule in your workspace as family trees: a re-run is a child of the author's capsule, a repair a child of your run. Each step says what changed (model, network) and whether the results agree. Costs are summed only where recorded; otherwise the total is marked not known. |
| **Repair** | When your run fails, pick an agent and a substitute model. The page says exactly what changes before anything runs. |
| **Credit** | Shapley values per tool or agent, measured with real exam runs over every coalition. |
| **Passport** | `agent-facts.json` with NANDA AgentFacts fields. One score per agent, model and task type, built only from capsules whose seal holds and whose output re-grades to the claimed verdict. No global score. |
| **Child teams** | Two teams under a new lead. The child is accepted only if it passes every exam; an exam with no answer to grade is *cannot check*, never a failure. |
| **Policy** | A consent card before any partner site is contacted (official runtime). Sensitive fields are withheld in code, so no model sees them. |
| **Coding agents** | Claude Code or Codex can write a capsule whose check is a command (`pnpm capsule command`). The site shows how to re-run it; the browser never runs code. |

## Try it locally

Requirements: Node 22.18 or newer, pnpm, and Chrome or Playwright's Chromium for the checks.

```bash
pnpm install
```

```bash
pnpm build && pnpm --dir apps/web exec vite preview --port 4173
```

`pnpm build` also writes the partner site's copy of the runtime (`apps/partner/runtime/`),
so `node scripts/serve_site.mjs apps/partner --port 4174 --open-as localhost` serves it.

Open http://127.0.0.1:4173/, then add your own AI provider key in *AI model settings*
(bring your own key). The key stays in your browser and goes only to the provider you chose.
A hosted copy can pay for the model instead, so a visitor needs no key
(`docs/deployment.md`, "Model calls the site pays for").
To try the import, use the capsules the bench writes to `bench/results/<time>/capsules/`,
or write one with `pnpm capsule command` (see `docs/capsules.md`).

## Check everything with one command

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm judge:check
```

It runs what the repository already has, in this order: a preflight, the unit tests, type
check and production build, the official checker on both sites, both sites on their own
simulated machines, what those machines serve over HTTP (manifests, every network they
name, the runtime files byte by byte, CORS headers), the browser checks, and the cleanup.
It took under a minute on the computer it was written on; the first run also downloads the
official checker (GitHub) and the `debian:12-slim` Docker image.

- **Needs:** Linux (or WSL2), Node 22.18 or newer, pnpm, git, curl, Docker, and Chrome 120 or
  newer or Playwright's Chromium (`pnpm dlx playwright install --with-deps chromium`). Set
  `CHROME=<path>` to pick one. Ports 4173 and 4174 must be free. The preflight says what is
  missing.
- **No API key, and no live model.** A scripted model answers in the AI provider's place.
  The pages, the browser runtime, the site actions, the partner call, the verification and
  the signed receipts are the real ones; the model's words are not.
- **Report:** each line is PASS, FAIL or NOT TESTED. The exit code is 0 only when every line
  is PASS, so a skipped step is never a success. Each step's full output is in
  `.cache/judge/`.
- **Cleanup** always runs, also after a failure or Ctrl+C, and is checked. The command never
  stops machines it did not start. If the process is killed outright (`kill -9`), run
  `scripts/vm.sh down`.
- **Not covered:** a live model's answers, a hosted site (`docs/deployment.md`), and
  `pnpm pack-check`, which CI runs.

## The demonstration

FABRIC is the infrastructure; the two sites are where it is shown. All their commercial data
is synthetic: Kestrel Parts and Ostrava Belts are not real businesses.

- `apps/web`: the FABRIC application, and also the demonstration shop **Kestrel Parts**. It
  publishes two networks over the same synthetic data, with different execution
  requirements:
  - `fabric_bench`: the main network. It calls the partner, so it needs `http.origin`: the
    official runtime runs it after the visitor agrees on a consent card, and Fabric's own
    engine reports that it cannot. The exams run on this network.
  - `fabric_desk`: the same assistant without the partner call, which both runtimes run.
- `apps/partner`: **Ostrava Belts**, an independent agent site on its own origin (network
  `ostrava_belts`). It supplies lead times through its own action. It never sees the chat,
  the main site's instructions or the key. It is not part of FABRIC.

`bench/` is the experiment and benchmark tooling; it only shares a word with the
`fabric_bench` network. `docs/architecture.md` has the full map of who does what, the
demonstration in order, and which data is synthetic, benchmark reference or measured.

Both pass the official checker (`conformance/check_site.mjs`, Stage 1, pinned to the
runtime's commit), served on this machine and on the hosted addresses.

## Deployment

The submission is `apps/web` (FABRIC, with the Kestrel Parts site), built to
`apps/web/dist/` and served at the root of its own origin; Ostrava Belts (`apps/partner/`)
goes on a second host name. `docs/deployment.md` lists the public files and their roles,
the host settings (CORS only on the manifests, network files and `agent-facts.json`; the
sandbox worker's CSP; no framing block on the partner's bridge), the verified local
and hosted results, the checklist to publish again, and what is still open.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm judge:check` | Unit tests, type check, build, official checker, simulated machines and browser checks, in one run with a report. See above. |
| `pnpm test` | Unit tests (core, exec, bench). |
| `pnpm typecheck` | Type check of the site and `@fabric/exec`. |
| `pnpm check` | Checks the vendored runtime against agentic-web at its commit, builds and serves both sites (each with its own copy of it) and runs the official checker on each. |
| `pnpm pack-check` | Packs `@fabric/core` and `@fabric/exec`, installs both in an empty project with npm, uses them from plain Node and type-checks a TypeScript caller there. |
| `scripts/vm.sh up` then `pnpm --filter @fabric/e2e e2e` | Runs each site in its own hardened Docker container and checks, in a real browser: the consent card, where the key goes, what the partner sees, tenant isolation, capsule import, re-run, repair and the ledger, discovery, and *Run and verify* on both runtimes with a signed receipt. `scripts/vm.sh down` stops them. |
| `node scripts/host-sites.mjs --web https://MAIN --partner https://PARTNER` | Prepares the two folders to upload to a static host, with the real addresses and headers. Publishes nothing. See `docs/deployment.md`. |
| `pnpm capsule command\|verify\|rerun\|passport` | The capsule CLI. See `docs/capsules.md`. |
| `pnpm bench` | Runs the exams on one or more models and writes one capsule per run. |
| `pnpm credit --model gemini:<model>` | Credit per tool (Shapley). |
| `pnpm team --model gemini:<model>` | Two parent teams and their child, with the exam gate. |
| `pnpm perf` | Measures `@fabric/exec` against an earlier commit on scripted workloads, with no model and no network. About a minute. See `docs/performance.md`. |
| `pnpm discover` | Probes every site on the challenge's public list and writes a report. |
| `pnpm engines --model gemini:<model>` | The 5 exams on `fabric_desk`, on the official runtime and on Fabric's own engine, graded by the same code. |

The bench reads keys from a local `.env` (see `.env.example`). Keys are never written to
results, capsules or the repository.

## Results so far

All on the synthetic Kestrel Parts data, graded by fixed code. Single runs are noisy; read them as a
first measurement.

- **Model comparison** (1 network, 5 exams, 3 repeats): `gemini-3.5-flash-lite` passed
  14 of 15, `gemini-3.1-flash-lite` passed 15 of 15. The gap is too small to make claims
  about models.
- **Credit** on `gemini-3.5-flash-lite` (15 coalitions x 5 exams, 1 repeat, 75 runs):
  `website_lookup_part` 2.25 exams, `website_search_docs` 0.92, `website_get_customer`
  0.92, `fabric_math` 0.92. Each exam depends on one tool, and the lookup tool serves two.
- **Child team**: not measured yet. The last run got HTTP 429 (quota) on every exam, so
  every gate is *cannot check*.
- **Discovery** (2026-12-26 UTC, `pnpm discover`): of 335 sites on the public list, 330
  manifests were read, 321 have a network that passes the official runtime's own validation,
  156 call partner sites, and none publishes a passport (`agent-facts.json`) yet.
- **Two engines** (2026-12-27 UTC, `pnpm engines`, `gemini-3.5-flash-lite`, network
  `fabric_desk`, 5 exams, 3 repeats): the official runtime passed 15 of 15, Fabric's own
  engine passed 15 of 15, and they gave the same verdict on all 15 exam runs. These exams are
  easy for this model, so the result shows that the network runs the same on both engines,
  not that the engines are equal on harder work.
- **Cost**: not known for these models, so capsules record `null`.

## Modules

| Module | State |
| --- | --- |
| Identity and trust | Agent fingerprint, capsule seal, passport with AgentFacts fields and per-task scores, receipts signed with a per-workspace key (ECDSA P-256). Capsules and the passport are not signed. |
| Policy | Consent per partner origin (runtime), sensitive fields withheld in code, bounded composition (runtime depth and step limits). |
| Orchestration | Repair with approval, child teams with an exam gate. |
| Ledger | Family trees from capsule parents, recorded cost and tokens, Shapley credit (bench). |
| Conformance | Official checker on both sites, plus five exams graded by code, on two runtimes. |
| Discovery | Site list, probe of manifest, networks, partners and passport, exam matching by digest, one consent gate per origin, hand-off to *Run and verify*. |

## Layout

```
apps/web        the FABRIC application (React, Vite) and the Kestrel Parts demo site's public files (manifest, networks)
apps/partner    Ostrava Belts, the independent partner site (static)
packages/core   capsule, seal, exams, run loop, credit, teams, passport, CLI
packages/exec   discovery, runtime contract, two runtimes, artifact inspection, envelope, states, retries, verification, signed receipts
bench           experiments and benchmarks on real models (Node, same runtime and actions as the site); not the fabric_bench network
e2e             browser checks with Playwright
scripts         checker runner, static server, simulated machines (Docker), runtime copy and check, judge check
vendor          the official browser runtime, the one tracked copy (agentic-web, unchanged)
docs            architecture.md, deployment.md, exec.md, capsules.md, discovery.md, performance.md, stabilization.md (audit record), workspace-*.md, local-workspace.md
```

## Packages

`@fabric/core` and `@fabric/exec` work outside this repo. `pnpm pack` in either package
builds it to `dist/` (JavaScript and type declarations, `scripts/build-packages.mjs`) and
packs that. `@fabric/exec` carries the official runtime files it reuses (the network parser
and validator), unchanged, with their license and `SOURCE.md`. Both are `private`, so
neither is published to a registry: install the tarballs. Inside the repo the apps, bench
and tests use the TypeScript sources.

## Sources and credits

- [Open Agentic Web spec and checker](https://github.com/cognizant-ai-labs/agentic-web).
  Its browser runtime is vendored once, unchanged, in `vendor/agentic-web/runtime/` (commit,
  nsdeploy base, generated bundle and license in its `SOURCE.md`). The build copies it to each
  site's `/runtime/` (`scripts/runtime.mjs`), and fails if either copy differs from it.
- [NANDA AgentFacts schema](https://github.com/projnanda/agentfacts-format), copied
  unchanged to `packages/core/src/vendor/`.

## License

Apache 2.0. See `LICENSE`.
