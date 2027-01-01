# Fabric

**Empieza con un cuaderno.** Añade tus notas o archivos de texto y escribe lo que necesitas.
Pulsa **Crear documento**. Dos roles trabajan en paralelo, el tercero integra sus aportes.
Edita el resultado, descárgalo o pide cambios conservando el original. Tus cuadernos se guardan en
este navegador. El proveedor recibe los materiales al ejecutar la tarea.

**En Linux**, desde este repositorio con Node 22.18 o superior, ejecuta `./Fabric.sh /ruta/a/tu/proyecto`.
La primera vez prepara las dependencias y compila el sitio. Con Python 3.10 o superior también puedes
delegar al equipo de la carpeta. Los hechos aprendidos se comparten con el equipo de esa carpeta y el historial por agente se mantiene separado. Local se refiere al coordinador. Comprueba el destino del modelo antes de enviar.
Para Codex y Claude Code abre el tablero y copia la invitación de cada agente en su sesión en esa carpeta.
Cada agente debe poder acceder a la carpeta y a su proveedor. Compartir una invitación no inicia sesión.

| Para trabajar en | Ruta |
| --- | --- |
| Cuaderno, fuentes y editor | [apps/web/src/Notebook.tsx](apps/web/src/Notebook.tsx) |
| Coordinación web y permisos | [apps/web/src/harness.ts](apps/web/src/harness.ts) |
| Servicio local y tablero | [packages/cli/src](packages/cli/src) |
| Delegación y memoria local | [packages/harness](packages/harness) |
| Pruebas de los recorridos | [tests/e2e](tests/e2e) |

A QA build can include a one-command local launch. Run `pnpm cli:pack`, then
`pnpm --dir apps/web exec vite build --mode workspace` and
`node scripts/site/workspace.mjs https://qa.fabric-kestrel-qa.pages.dev dist/cli/fabric-cli-*.tgz`.
The command only appears when the package is available.

## Advanced view

**Bring your own task, coordinate contributors and review the result.**

The default page opens the workspace. Paste a brief and optional source text, or load a text,
Markdown or CSV file. Adjust the team before starting. One editor can work alone. With multiple
roles, up to two agents run concurrently. Open a role to override the provider model, add role notes,
exclude direct document input or select earlier answers. The editor receives all answers.
Enable Pause before editor to require a separate approval. Cancel individual requests or stop the team.
Rerunning skips completed answers. The activity log covers the latest run until switching tasks or reloading.
Manual answers also work offline after the page loads. Required phrases check exact text only.
Download a task as JSON to import it on another device. A revision keeps the previous task.
Exports include notes and sources. Answers may quote source material even when direct input is off.
All roles share the configured provider. A cancellation discards late results but cannot reverse billing.
After synthesis open Adaptive review. Invite specific roles to read the full draft, including any
quoted material. This loop omits direct memory, source files and tools. Each round requests
structured reviews. Automatic mode orders reviewers by observed objection frequency and response
time within the current task session. It starts in pairs and can switch to sequential checks.
Automatic mode collects all feedback when only one editor call remains, near the round limit or
when multiple reviewers have raised objections. Sequential mode stops at the first objection. Parallel review collects every vote in pairs.
Automatic and Sequential skip reviewer requests for drafts already failing local checks.
An approval names the exact passages it depends on. A rewrite that changes one of them, or an approval that names none,
sends that reviewer back first. An approval whose passages are intact waits, and its reviewer does the final check.
It never counts for the new text: all invited reviewers must approve the same final draft, and code checks the required
phrases and length again. Collecting all feedback, as above, asks everyone at once.
Deferred checks measure skipped requests within a round, not a guaranteed reduction in total cost.
Scheduling samples stay in memory and reset on reload, task switch or manual reset.
Repeated drafts and local regressions stop the loop. Save a proposal as a separate task before
leaving. Existing request budgets and the optional editor approval apply to every round.

Role tools are off by default. Enable exact line search or draft checks on a tool-capable model.
To allow a second opinion, enable consultations on both the editor and each willing contributor.
Only the editor can request one critique per contributor per run. A critique receives the role, goal and its prior answer.
Each task allows five provider attempts per role by default (adjustable from zero to 50). Failed attempts count.
The browser reserves calls before sending. This is a local usage control, not a billing cap. Revisions reset counters.
Role memory is explicitly saved, included in exports and reused in revisions. Forgetting affects only the current copy.
Word and phrase checks flag issues for human review without blocking the next step.


For Pages run `pnpm --dir apps/web build:workspace https://your-host.example` and deploy
`.cache/workspace`. Use the exact site origin. This build includes only the document workspace
network. The model service still needs its AI and quota bindings.

With `fabric open`, on your computer, the same question goes to a team of agents that remember (`docs/design/harness.md`),
and *History* shows what they, your coding agents and you did. What is above is then in *Drafts, step by step*.

The page opens with one question, *What do you need?*, and one button. *Show all options* adds the projects, the
editor and each agent's settings. Below it, *Check an agent's work* has the tools that test agents: *Agent team*, *Check a file*,
*Find agents*, *Ask another site*, *Agent scores* and *Run and verify*. They use Kestrel Parts, a made-up shop.
The first screen with one question, the explanations and the chat with the shop's agent open only on
localhost, at `/?lab`.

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
`scripts/site/host-sites.mjs` writes: the partner's public address and the model the site pays for.
Both shops and all their data are synthetic.

**Ours and not ours.** Everything in `vendor/` is third party and never edited: the official
runtime at one upstream commit. That includes `generated/agent-runner.bundle.js` (1.57 MB), a
generated file that upstream ships for its optional LangChain runner and that the default runner
does not load. It stays so that the copy equals upstream. `vendor/agentic-web/runtime/SOURCE.md` has
the commit, the bundle's sha256 and how upstream builds it; `pnpm test` checks that hash, and
`pnpm check` compares every file with upstream. CI runs both. The rest is ours, except
four files copied from the challenge's repository and NANDA's: `scripts/check/serve_site.mjs` (static
server), `apps/partner/bridge/action-bridge.html`, `apps/partner/assistant.css` (both sites use it) and
`packages/core/src/vendor/agentfacts_schema.json`.

## Install it and put your agents to work

```bash
npm install --global --ignore-scripts https://fabric-kestrel.pages.dev/fabric-cli.tgz
```

Then run `fabric open` in a project. Claude Code, Codex and other agents take tasks from one board, on one
computer or through git, and a task is done only when a second agent passes the same check. `docs/use/cli.md`

From a clone, `./Fabric.sh` opens the same workspace in its own window on Linux with Chrome or Chromium, and
closes its two local servers with the window. `pnpm cli:check` installs the command in an empty project and
seals a capsule of our own packaging tests.

## Run the site from this repository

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

To publish a copy: `node scripts/site/host-sites.mjs --web https://MAIN --partner https://PARTNER`
prepares two folders for a static host and uploads nothing. The steps are in `docs/operate/deployment.md`.

## Use Fabric as a library

[Download the alpha.2 SDK and offline API reference](https://github.com/cpantaleon06-coder/FABRIC/releases/tag/v0.1.0-alpha.2) · [Changes](CHANGELOG.md) · [Contributing](.github/CONTRIBUTING.md) · [Roadmap](docs/ROADMAP.md)

[SDK guide](docs/use/sdk.md) · [Core](packages/core/README.md) · [Execution](packages/exec/README.md)

With Node 22.18+ and pnpm 12, build the two local ESM packages and run an offline
example that checks a capsule, verifies a signature and spots an edited price.

```sh
pnpm install --frozen-lockfile
pnpm sdk:pack
```

The validated archives, examples and SHA-256 checksums are in
`dist/sdk/0.1.0-alpha.2/`. Follow the included README to install them in your
own project. The alpha is distributed as local files. No npm publication is required.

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
| **First screen** (localhost, `/?lab`) | One question, one button, and a machine that shows the answer, what the rule wants, the result in plain words, and whether the agent looked up the shop's data or can have guessed. Below it, answer in the agent's place, break the seal of a real capsule, and run its test on your own model. Every other tool is closed until you open it |
| **Run and verify** | Inspect a network with its hashes pinned, see which runtime can run it, run it on the official runtime or on Fabric's own engine, verify the answer in six separate stages, and export a receipt signed by your workspace's key. `docs/design/exec.md` |
| **Find agents** | Find agent sites from one URL or the challenge's public list, and read their networks, partners and passport. Each other origin is read only after you allow it. `docs/design/discovery.md` |
| **Work capsules** | A piece of agent work with the check it must pass. Import one and see *Author says*, *Checked here* and *Your result*. If your run fails, pick a substitute model for one agent, and see the change before it runs. `docs/use/capsules.md` |
| **History, credit, agent scores** | What was done, who decided and what it used. Family trees of capsules with recorded cost, Shapley credit per tool, and one score per agent, model and task type. No global score |
| **Agent team** | One goal, three agents at once under a shared budget of model calls. Code checks every fact against the shop's own record, a discrepancy goes to a reviewer, and what stays open goes to you. The session survives a closed page. `docs/design/team.md` |
| **Check documents** | An agent answers from your own documents and must quote them. Code finds each quote in its original, shows where two documents differ, and waits for the approvals you choose. The signed file can be checked again without a model. `docs/design/documents.md` |
| **Child teams** | Two teams under a new lead, accepted only if the child passes every exam |
| **Policy** | A consent card before any partner is contacted. Sensitive fields are withheld in code, so no model sees them |
| **A team that remembers** | The first screen on your computer: one question, a team you write. The agents decide who does each part while they work; fixed code keeps the limits. What they learn is shared, with its author and origin. Nobody checks the answer. `docs/design/harness.md` |
| **Shared task board** | On your computer: tasks with the command that decides if they are done, taken by one agent and checked again by another. The page shows it live and never runs a command. `docs/use/cli.md` |
| **Drafts** | Three prompts, planner, reviewer and editor, on your model or pasted from other tools. No rule checks a draft, and the page says so |
| **Ask another site** | One request to the partner, blocked or allowed once, and the evidence that ties the answer to the partner's result. A second reader in Python checks the receipt's fields and signature. `packages/verify-python` |
| **Workspaces** | Separate bodies of work in one browser, with their own signing key and a backup file. Not multi-tenant security. `docs/use/workspaces.md` |

Artifact integrity, receipt authenticity, a correct run, independent verification and human
approval are different guarantees, and FABRIC never shows one as another (`docs/design/architecture.md`).

## Results so far

On the synthetic Kestrel Parts data, graded by fixed code. Few runs; read them as a first measurement.

- **Exam E2, version 2** (29 Dec 2026, 3 repeats): it now asks for the exact part, price and supplier as
  JSON, because version 1 also passed an answer that denied the right price. `gemini-3.5-flash-lite`
  passed 3 of 3 on the local network, and `gpt-oss-20b`, the model the hosted site pays for, 3 of 3 on
  the hosted network. The model and engine comparisons below used E2 v1.
- **Check the scores yourself:** the 14 files behind the *Agent scores* of the hosted site and of this repository are in
  [`docs/results/capsules`](docs/results/capsules). `pnpm capsule verify FILE` grades
  one again, and `pnpm test` grades them all.
- **[Child team](docs/results/gemini-team.md)** (31 Dec 2026 UTC, local revision b9505af, E2 v2): with one run per exam on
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
apps/web                 FABRIC and the Kestrel Parts site: the entry
apps/partner             Ostrava Belts, the second agent site (static)
packages/core            capsules, exams, credit, teams, passport
packages/exec            discovery, inspection, two runtimes, verification, signed receipts
packages/cli             the fabric command: workspace, shared task board, checks as capsules
packages/harness         the team of agents with memory that fabric open runs, in Python
packages/verify-python   a second reader for receipts, in Python
tests/bench              experiments with real models, in Node, and their unit tests
tests/e2e                browser checks with a scripted model
scripts/build            packages, installer, API reference, release
scripts/check            official checker, our regression run, static server, containers
scripts/site             runtime copies, generated networks, hosting folders, daily quota
examples/sdk             three files that use the library
docs/use                 guides: the command, the library, capsules, workspaces
docs/design              how it works: architecture, execution, discovery, agent team
docs/operate             deployment and the security review
docs/results             measurements
vendor                   the official runtime, unchanged (third party)
```

| Command | What it does |
| --- | --- |
| `pnpm start` | Build and serve both sites |
| `pnpm test`, `pnpm typecheck` | Unit tests; type check |
| `pnpm check` | The vendored runtime against upstream, and the official checker on both sites, served locally |
| `pnpm judge:check`, `pnpm pack-check` | Our regression run; the two packages in an empty project |
| `scripts/check/vm.sh up`, `pnpm --filter @fabric/e2e e2e`, `scripts/check/vm.sh down` | The browser checks alone, on two containers |
| `pnpm fabric`, `pnpm cli:pack`, `pnpm cli:check` | The command `fabric` from source; its installable archive in `dist/cli/`; that archive in an empty project |
| `pnpm capsule command\|verify\|rerun\|passport` | The capsule CLI for coding agents |
| `pnpm bench`, `credit`, `pnpm run team`, `engines` | Experiments with a real model. They read keys from a local `.env` (see `.env.example`), and never write them to results or capsules |
| `pnpm networks` | Make `fabric_desk` and the team's three networks again from `fabric_bench`, after editing it |
| `pnpm discover`, `pnpm perf` | Probe the public site list; measure the engine against an earlier commit |

## Credits and license

Apache 2.0, see `LICENSE`. The runtime comes from
[agentic-web](https://github.com/cognizant-ai-labs/agentic-web) and its base
[nsdeploy](https://github.com/cognizant-ai-lab/nsdeploy), both Apache 2.0. The passport uses the
[NANDA AgentFacts schema](https://github.com/projnanda/agentfacts-format). The page's typeface is
[Manrope](https://github.com/googlefonts/manrope), under the SIL Open Font License 1.1
(`apps/web/src/fonts/OFL.txt`).
