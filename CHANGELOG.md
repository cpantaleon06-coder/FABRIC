# Changelog

## Unreleased

- Add a start page with the two ways to use Fabric, an installer, guides, questions, terms and a storage notice, in Spanish
  and English. The notebook is at `/?app`.
- The installed notebook finds Claude Code, Codex and Ollama and gives each one a part of the work. It can add files of any
  visible folder in the home folder, change project without closing, and share notebooks through the project's folder.
- The notebook shows which quotations of the document are not in its sources, word for word, with fixed code.
- One answer can take five minutes instead of two. A second `fabric open` shows the window that is already open.
- Add the `fabric` command (`packages/cli`): `fabric open` serves the workspace on your computer, and
  `fabric task` keeps a task board that agents share, where a task is done only when a second agent passes
  the same check (`docs/use/cli.md`).
- Add drafts, web agent handoffs with a one-time permission, and a second reader for receipts in Python
  (`packages/verify-python`).
- Add `runTeam`, `assessTeam`, `buildTeamReport` and `verifyTeamReport` to `@fabric/exec`: a team of agents
  under one budget of model calls, with sessions that resume and a report that can be checked (`docs/design/team.md`).
- Add the team harness (`packages/harness`, Python) to `fabric open`: agents that give each other parts of a goal
  inside fixed limits, with an automatic memory for each one (`docs/design/harness.md`).
- `fabric open` has one place to ask. Its question goes to the team harness, which now takes a document, exact words the
  answer must have, a pause before the final answer and a model for each agent. Facts are shared by the team with their author
  and origin. The three agents of the page moved to *Drafts, step by step*, and take the question if there is no Python.
- *History* in `fabric open` joins the team's jobs, the task board and this browser's runs.
- Add `fabric work`: an agent takes the board's tasks by itself, with a time limit, and checks the work of others at once. The
  page shows who is connected, for how long a task has been taken, and why nothing moves.
- Adaptive review no longer accepts a draft that an earlier approver did not read. A change ends the approvals it touches,
  the others are checked again on the final text, and reviewers are ordered by what they found before.
- Add `runDocumentReview`, `decideDocumentReview`, `assessDocuments` and `verifyDocumentReview` to `@fabric/exec`, and
  *Check documents* to the site: quotes found in their originals, differences between documents, approvals the
  visitor chooses, and a signed file that can be checked again (`docs/design/documents.md`).
- `fabric open` works without a key: the whole page uses the hosted site's free model, unless the project names its own.
- Open with one question and one button. *Show all options* brings back the projects, the editor and the agents' settings.
- Group the tools in three: *Check documents*, *Check an agent's work* (agent team, files, history, discovery, the partner, scores and runs) and *Settings*.
- Record the tokens of each model call in executions, and show actions, decisions and use in *History*.
- Add an optional daily quota per visitor to the hosted model service (`docs/operate/deployment.md`). It is off by default.
- Reorder the repository. `bench` and `e2e` are under `tests/`, `audit` is `packages/verify-python`, the command moved
  out of `packages/core`, and `scripts/` and `docs/` are grouped by purpose. The names `@fabric/core` and
  `@fabric/exec` and what they export are unchanged.

## 0.1.0-alpha.2

First GitHub prerelease of the Fabric SDK. The two ESM packages target Node 22.18+.
Download the SDK and offline API reference from the release assets. The npm registry
is not used to distribute Fabric.

- Rebuild the SDK into a fresh directory. Preserve the previous output if a build fails.
- Reject missing modules, missing declarations, unexpected installed files and installation hooks.
- Preserve the source bytes of both schemas and verify the bundled runtime subset.
- Generate API documentation with TypeDoc. Include tested JavaScript and TypeScript examples.
- Update Vitest and check the dependency audit in CI.

The exam versions, capsule format and receipt format are unchanged. Install both alpha.2
archives together. The API may change before a stable release.

## 0.1.0-alpha.1

Local preview of the core and execution libraries, with verification examples and checksums.
