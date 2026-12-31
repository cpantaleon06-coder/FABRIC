# Fabric

## Local agent workspace

After `pnpm install` and `pnpm build`, launch `./Fabric.sh` on Linux with Chrome or Chromium
and Node 22.18+. The launcher uses a separate browser profile and closes the two local
servers when the window exits. Alternatively use `pnpm start` and open http://127.0.0.1:4173/?studio.

Write a task and edit the three roles before running. With a configured provider the planner
and reviewer work in parallel on the same model. The editor receives their replies and the task.
Without a provider, copy the prompts into other tools and paste the replies back. Review the final
draft yourself. To revise earlier work, clear the editor answer first. Tasks are saved in this
profile and included in **Your data** backups. Use **Verification tools** for the graded shop exercises.

New Google AI Studio keys default to `gemini-3.5-flash-lite`. To change an existing profile,
open **Model settings** and edit **Model** in the advanced settings before saving. In a live run
on 31 Dec 2026 UTC, the editor received both contributions and returned 22,476 cents and 29
units remaining for an order of 12 at 1,873 cents each from 41 in stock. The draft survived
a reload and the downloaded task contained no provider key. One planner call on
`gemini-3.8-flash` hit the two-minute limit. **Run remaining agents** keeps completed answers.

After building, run `node e2e/studio.live.mjs` with `GEMINI_API_KEY` in the local `.env`
to repeat the three live calls. This consumes provider quota. The regular browser tests use a scripted model.

For a Linux menu entry, copy `scripts/fabric-workspace.desktop.in` to
`~/.local/share/applications/fabric-workspace.desktop` and replace `@FABRIC_DIR@` with the absolute
path to the directory containing `Fabric.sh`.

Web agent handoffs: use **Prepare LM-330 check** to inspect a partner call. See the [offline Python field audit](audit/README.md) for its scope and limitations.

**It worked on my agent. Prove that it works on mine.**

When agents on different sites and runtimes work together, the receiver has to trust a result
it did not see being made. FABRIC is an open execution-assurance layer for the
[Open Agentic Web](https://github.com/cognizant-ai-labs/agentic-web): it inspects a published
agent network, says which runtime can run it, runs it, checks the answer with fixed code and
gives a signed receipt that anyone can check. Fixed code decides PASS, FAIL or CANNOT CHECK; a
model never decides.

**Open it: https://fabric-kestrel.pages.dev/** (no key and no account needed). This is our entry for
the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

## What is what

| | Where | Role |
| --- | --- | --- |
| **The network file** | [`fabric_bench.network.json`](https://fabric-kestrel.pages.dev/fabric_bench.network.json) | **The canonical `.json` of the entry**: the agents, their instructions and their tools |
| Its index | [`agent-manifest.json`](https://fabric-kestrel.pages.dev/agent-manifest.json) | The site's public manifest. It names that network and `fabric_desk`, the same assistant without the partner call |
| The runtime | [`/runtime/`](https://fabric-kestrel.pages.dev/runtime/index.js) | The official browser runtime, unchanged |
| Passport | [`agent-facts.json`](https://fabric-kestrel.pages.dev/agent-facts.json) | An extra, not part of the spec: who the agent is, and one score per model and exam |
| The site | `apps/web` | FABRIC, and the demonstration shop **Kestrel Parts** whose assistant it runs |
| The partner | `apps/partner`, at https://ostrava-belts.pages.dev/ | **Ostrava Belts**, a second agent site. `fabric_bench` calls it for lead times, so there is a real call between two origins, with consent, to show and to test. Without it that part of the entry does not work. It is not part of FABRIC |

The hosted network differs from the one in this repository in two values that
`scripts/host-sites.mjs` writes: the partner's public address and the model the site pays for.
Both shops and all their data are synthetic.

**Ours and not ours.** Everything in `vendor/` is third party and never edited: the official
runtime at one upstream commit. That includes `generated/agent-runner.bundle.js` (1.57 MB), a
generated file that upstream ships for its optional LangChain runner and that the default runner
does not load. It stays so that the copy equals upstream. `vendor/agentic-web/runtime/SOURCE.md` has
the commit, the bundle's sha256 and how upstream builds it; `pnpm test` checks that hash, and
`pnpm check` compares every file with upstream. CI runs both. The rest is ours, except
four files copied from the challenge's repository and NANDA's: `scripts/serve_site.mjs` (static
server), `apps/partner/bridge/action-bridge.html`, `apps/partner/assistant.css` (both sites use it) and
`packages/core/src/vendor/agentfacts_schema.json`.

## Check work from the terminal

The [standalone CLI and agent handoff guide](docs/cli.md) covers Claude Code, Codex
and GitHub Actions. Run `pnpm cli:check` to install the CLI in a temporary project
and produce a sealed record of Fabric's own SDK packaging tests.

## Use Fabric as a library

[Download the alpha.2 SDK and offline API reference](https://github.com/cpantaleon06-coder/FABRIC/releases/tag/v0.1.0-alpha.2) · [Changes](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Roadmap](ROADMAP.md)

[SDK guide](docs/sdk.md) · [Core](packages/core/README.md) · [Execution](packages/exec/README.md)

With Node 22.18+ and pnpm 12, build the two local ESM packages and run an offline
example that checks a capsule, verifies a signature and spots an edited price.

```sh
pnpm install --frozen-lockfile
pnpm sdk:pack
```

The validated archives, examples and SHA-256 checksums are in
`dist/sdk/0.1.0-alpha.2/`. Follow the included README to install them in your
own project. The alpha is distributed as local files. No npm publication is required.

## Run it on your computer

Node 22.18 or newer and pnpm:

```bash
pnpm install
```

```bash
pnpm start
```

It builds and serves both sites, the main one at http://127.0.0.1:4173/ and the partner at
http://localhost:4174/. A local copy has no paid model, so add your own provider key in *AI model
settings*. The key stays in your browser and goes only to the provider you chose.

To publish a copy: `node scripts/host-sites.mjs --web https://MAIN --partner https://PARTNER`
prepares two folders for a static host and uploads nothing. The steps are in `docs/deployment.md`.

## Check it yourself

You do not need to trust our tests.

1. **Read the public files** in the table above, from any origin.
2. **Run a network in your browser.** On the site, *Run and verify*, then change one character of
   the downloaded receipt and check it again.
3. **Run the challenge's own checker** on the public address:

   ```bash
   git clone https://github.com/cognizant-ai-labs/agentic-web && cd agentic-web && node conformance/check_site.mjs https://fabric-kestrel.pages.dev/
   ```

`pnpm judge:check` is our own regression run, not a certification: unit tests, type check,
build, the official checker, both sites in separate Docker containers, and browser checks of consent,
receipts, capsules, the agent team and workspaces. It needs Linux (or WSL2), Docker, git, curl, Chrome 120 or newer
(`CHROME=<path>` picks one) and free ports 4173 and 4174. It uses a **scripted model**, not a live
one. Each line says PASS, FAIL or NOT TESTED, a skipped step is never a success, and the full output is
in `.cache/judge/`.

## What it does

| | What you get |
| --- | --- |
| **First screen** | One question, one button, and the result in plain words. Every other tool is closed below it until you open it |
| **Run and verify** | Inspect a network with its hashes pinned, see which runtime can run it, run it on the official runtime or on Fabric's own engine, verify the answer in six separate stages, and export a receipt signed by your workspace's key. `docs/exec.md` |
| **Find agents** | Find agent sites from one URL or the challenge's public list, and read their networks, partners and passport. Each other origin is read only after you allow it. `docs/discovery.md` |
| **Work capsules** | A piece of agent work with the check it must pass. Import one and see *Author says*, *Re-graded here* and *Your run*. If your run fails, pick a substitute model for one agent, and see the change before it runs. `docs/capsules.md` |
| **History, credit, agent scores** | Family trees of capsules with recorded cost, Shapley credit per tool, and one score per agent, model and task type. No global score |
| **Agent team** | One goal, three agents at once under a shared budget of model calls. Code checks every fact against the shop's own record, a discrepancy goes to a reviewer, and what stays open goes to you. The session survives a closed page. `docs/team.md` |
| **Child teams** | Two teams under a new lead, accepted only if the child passes every exam |
| **Policy** | A consent card before any partner is contacted. Sensitive fields are withheld in code, so no model sees them |
| **Workspaces** | Separate bodies of work in one browser, with their own signing key and a backup file. Not multi-tenant security. `docs/workspaces.md` |

Artifact integrity, receipt authenticity, a correct run, independent verification and human
approval are different guarantees, and FABRIC never shows one as another (`docs/architecture.md`).

## Results so far

On the synthetic Kestrel Parts data, graded by fixed code. Few runs; read them as a first measurement.

- **Exam E2, version 2** (29 Dec 2026, 3 repeats): it now asks for the exact part, price and supplier as
  JSON, because version 1 also passed an answer that denied the right price. `gemini-3.5-flash-lite`
  passed 3 of 3 on the local network, and `gpt-oss-20b`, the model the hosted site pays for, 3 of 3 on
  the hosted network. The model and engine comparisons below used E2 v1.
- **[Child team](docs/gemini-team.md)** (31 Dec 2026 UTC, local revision b9505af, E2 v2): with one run per exam on
  `gemini-3.5-flash-lite`, parts passed 3/5, accounts 2/5 and their combined team 5/5.
- **Two models** (5 exams, 3 repeats): `gemini-3.5-flash-lite` passed 14 of 15 and
  `gemini-3.1-flash-lite` 15 of 15. The gap is too small to make claims about models.
- **Two engines** (`fabric_desk`, 5 exams, 3 repeats): the official runtime and Fabric's own
  engine passed 15 of 15 each. These exams are easy for this model, so this shows that the network
  runs on both, not that the engines are equal on harder work.
- **Credit** (75 runs, one repeat): `website_lookup_part` 2.25 exams; `website_search_docs`,
  `website_get_customer` and `fabric_math` 0.92 each.
- **Discovery** (2026-12-26): of 335 sites on the public list, 330 manifests were read, 321 have a
  network that passes the runtime's own validation, 156 call partners, and none publishes a passport yet.
- **Cost**: not known for these models, so capsules record `null`.

## Repository

```
apps/web        FABRIC and the Kestrel Parts site: the entry
apps/partner    Ostrava Belts, the second agent site (static)
packages/exec   discovery, inspection, two runtimes, verification, signed receipts
packages/core   capsules, exams, credit, teams, passport, CLI
bench           experiments with real models, in Node
e2e, scripts    browser checks; checker, static server, containers, hosting
vendor          the official runtime, unchanged (third party)
docs            architecture, exec, capsules, discovery, workspaces, performance, deployment
```

| Command | What it does |
| --- | --- |
| `pnpm start` | Build and serve both sites |
| `pnpm test`, `pnpm typecheck` | Unit tests; type check |
| `pnpm check` | The vendored runtime against upstream, and the official checker on both sites, served locally |
| `pnpm judge:check`, `pnpm pack-check` | Our regression run; the two packages in an empty project |
| `scripts/vm.sh up`, `pnpm --filter @fabric/e2e e2e`, `scripts/vm.sh down` | The browser checks alone, on two containers |
| `pnpm capsule command\|verify\|rerun\|passport` | The capsule CLI for coding agents |
| `pnpm bench`, `credit`, `pnpm run team`, `engines` | Experiments with a real model. They read keys from a local `.env` (see `.env.example`), and never write them to results or capsules |
| `pnpm networks` | Make `fabric_desk` and the team's three networks again from `fabric_bench`, after editing it |
| `pnpm discover`, `pnpm perf` | Probe the public site list; measure the engine against an earlier commit |

## Credits and license

Apache 2.0, see `LICENSE`. The runtime comes from
[agentic-web](https://github.com/cognizant-ai-labs/agentic-web) and its base
[nsdeploy](https://github.com/cognizant-ai-lab/nsdeploy), both Apache 2.0. The passport uses the
[NANDA AgentFacts schema](https://github.com/projnanda/agentfacts-format).
