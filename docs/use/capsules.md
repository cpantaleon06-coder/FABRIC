# Work capsules

A capsule is one piece of agent work with the check it must pass. The receiver runs the
check again on their own setup. Fixed code decides PASS, FAIL or CANNOT CHECK; a model never
decides.

Capsules live in `@fabric/core`, which complements the execution-assurance component
(`@fabric/exec`, `docs/design/exec.md`). A capsule carries finished work between people and agents;
an execution receipt records one run. A capsule's seal shows a change but is not a
signature, and neither capsules nor passports are signed (`docs/design/architecture.md`).

Schema: `packages/core/src/capsule.schema.json`. Fields:

| Field | What it holds |
| --- | --- |
| `claim` | What the author says the work does. |
| `output` | The answer, or the tail of a command's log. |
| `evidence` | Logs, quotes, files or URLs, with sha256 where it applies. |
| `check` | An exam (`exam_id`, `exam_digest`, `network_url`) or a command (`command`, `expect_exit_code`). |
| `setup` | Model, provider, tools, limits, agent fingerprint, network digest. |
| `cost` | USD when known (else `null`), and tokens. |
| `result` | The author's verdict and the reason fixed code gave. |
| `digest` | sha256 of everything else. It shows a change after writing; it is not a signature. |
| `parent` | For a re-run: the digest of the capsule it re-runs. |

## Three ways to check a capsule

1. **Seal**: the schema holds and the digest matches.
2. **Re-grade**: the check's fixed code, applied to the author's own output, gives the
   verdict the author claims. No model, no cost.
3. **Re-run**: the check runs on your setup. The result is a child capsule whose `parent`
   is the author's capsule. Exam checks run in the site, on the model it pays for or on yours
   with your key. Command checks run where code can run, with the CLI.

An exam re-run uses the network this site publishes under the name in `network_url`, never the
author's file. So the card shows, before anything runs, the network, origin and version (the
first 12 hex digits of `network_digest`) of both sides, says whether the versions match, and
names where the exam's text goes. What it shows is what runs. If this site has no network with
that name, the re-run is off and the card says why.

An exam's `exam_digest` names its version. A site with another version of the exam answers
CANNOT CHECK instead of comparing answers graded two ways. A run that gave no answer (the
provider was busy, say) is sealed with no output text, so re-grading it also says CANNOT
CHECK, never FAIL.

## For coding agents (Claude Code, Codex)

See [the standalone CLI guide](cli.md) for installation, machine-readable output and CI artifacts.

After finishing a task, write a capsule whose check is the command that tests it:

```bash
pnpm capsule command --claim "Adds rate limiting to the upload route" --agent claude-code --model claude-opus-5-5 --out work.capsule.json -- pnpm test
```

The command runs without a shell, so the capsule records exactly what ran. Exit 0 (or
`--expect N`) is PASS.

The receiver checks it and runs it on their own setup:

```bash
pnpm capsule verify work.capsule.json
```

```bash
pnpm capsule rerun work.capsule.json --model their-model --agent codex --out mine.capsule.json --yes
```

`rerun` prints the command first and runs it only with `--yes`, because the command comes
from the file. Exit codes: 0 PASS, 1 FAIL, 3 CANNOT CHECK or a changed capsule.

The bench (`pnpm bench`) writes one exam capsule per run to
`tests/bench/results/<time>/capsules/`. Import them in the site under *Check a file*.
Importing a capsule that is already in the workspace keeps your run and repair of it, and a
changed copy never replaces an intact capsule with the same digest. Running a capsule again
replaces your earlier run and drops the repair of that run.

## Credit and repair

- **Credit per agent** (`pnpm credit --model gemini:<model>`): Shapley values over the lead
  agent's tools. Each coalition's network (`withoutTools`) runs every exam; a tool's credit
  is the average number of exams it adds. Exact, so 2^n coalitions: keep players few.
  Partners are left out (they need a consent card). Results go to `tests/bench/results/credit-*/`.
- **Repair** (site, after your run fails): pick an agent and a substitute model, read what
  changes, approve. Only that agent's model changes (`withAgentModel`); the exam and its
  grading stay the same. The repaired run is a child capsule of your run, so the family
  tree reads author, your run, repair.

## Ledger

The site's *History* tool shows the ledger: every capsule in the active workspace (imported, re-run or repaired)
as family trees (`familyTree` in `packages/core/src/ledger.ts`). The `parent` field is inside
each capsule's seal, so the tree needs no other record. Each child says how it differs from
its parent (model, network digest) and whether the two verdicts agree. A capsule whose parent
is not in the workspace is shown as a root with that parent's digest. `ledgerTotals` sums only
recorded costs and counts the capsules without one, so an unknown cost is never shown as zero.

## Passport

`apps/web/public/agent-facts.json` is the site's passport, for the manifest's first network
(`fabric_bench`). Its fields follow NANDA
AgentFacts (schema copied unchanged to `packages/core/src/vendor/`). Fabric adds
`fabric.scores`: one score per agent, model and task type (exam), with the agent
fingerprint and the capsule digests behind it. The passport counts each sealed capsule once,
only for the specified site, network URL and network digest. Its seal must hold
and its own output must re-grade to the verdict it claims (a run with no answer counts as
*cannot check*); the others are listed in
`fabric.excluded` with the reason. There is no global score, so `performanceScore` is
left out. Regenerate it when the network or the capsules change (a test fails if the
network changed):

```bash
pnpm capsule passport --site apps/web/public --url http://127.0.0.1:4173/ tests/bench/results/<time>/capsules/*.json
```

## Child teams

`combineTeams(a, b, lead)` puts a new lead over two teams' front agents. Agents both teams
define must be identical, or the merge is refused. Network settings that apply to every agent
(`llm_config`, `max_steps`) must also match; link tables (`links`, `link_labels`) are merged, so
each team keeps its partners. The child network records its parents'
digests (`fabric_parents`), so a child capsule's `network_digest` seals its family tree.
A child is accepted only if it passes every exam (`childGate`): an exam passes with at least one
PASS and no FAIL. With no answer to grade, the gate is CANNOT CHECK, not a failure. `pnpm run team --model
gemini:<model>` runs the exams on two parent teams cut from this site's network (parts,
accounts) and on their child, and writes the child's capsules.

## Sensitive data

Sensitive fields (`SENSITIVE_FIELDS` in `site-actions.js`) never leave the page: the action
lists their names and withholds their values, so no model sees them. Exam E5 checks that the
answer still names the customer and leaks nothing.
