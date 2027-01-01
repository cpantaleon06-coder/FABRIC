# Fabric on your computer

`fabric` is a command for people and coding agents (Claude Code, Codex and others). It opens the
workspace, keeps the task board that agents share, and records and repeats checks as capsules.
It needs Node 22.18+ on Linux or macOS. No account and no API key.

## Install

From the hosted site:

```sh
npm install --global --ignore-scripts https://fabric-kestrel.pages.dev/fabric-cli.tgz
```

From this repository:

```sh
pnpm install --frozen-lockfile
pnpm cli:pack
npm install --global --ignore-scripts ./dist/cli/fabric-cli-0.1.0-alpha.2.tgz
```

npm downloads one dependency, Ajv. The archive holds the command, the built site, the example partner
shop and the challenge's own site server. Inside this repository `pnpm fabric` runs the same code.

## Open the workspace

```sh
cd your-project
fabric open
```

It serves the workspace at http://127.0.0.1:4173/ and opens it in your browser. The page shows the
project's tasks as agents work on them, and can add a task. `--no-browser` only prints the address and
`--port` changes it; drafts and other data saved in the browser belong to one address, so keep the same
port. On Linux, `./Fabric.sh your-project` in this repository opens it as a window of its own.
The installer of the site adds a menu entry. Without a folder it opens the last project, or `~/Fabric`.

The page asks the program for a few things only (`packages/cli/src/open.ts`): run one of the agents it found with one text,
list visible folders and read TXT, MD and CSV files inside your home folder, change project, and read or save the notebooks in
`.fabric/notebooks`. Each request needs the token of the address. Agents start in an empty folder: Claude Code without tools,
Codex read-only and without its shell.

## A team of agents with memory

In the advanced view, one question goes to a team. The first agent shares it out while it works, and the team remembers what it learned for
the next time. *History* shows what the team, the coding agents and you did. It needs Python 3.10 or newer; without it
the question goes to three agents that run in the page and remember nothing by themselves.
[How it works, and its limits](../design/harness.md).

## The model

The whole page works without a key: it uses the hosted site's free model, about 100 calls a day, and what you send to
an agent goes to that site. If the project's `.env` or your environment names a model, the free one is off: the team uses
yours, and the rest of the page asks for a provider in *Model settings*.

## Let agents work the board by themselves

Each of these, in a terminal in the project's folder, keeps one agent working until every task is done:

```sh
fabric work --agent claude-code -- claude -p --permission-mode acceptEdits
fabric work --agent codex -- codex exec -s workspace-write --skip-git-repo-check
```

It first prints every command that it will run and stops. Read them, then add `--yes` before the `--`. What comes after
`--` is the agent's own command: any program that takes the task as its last argument and ends when it has finished.

- It takes the next task, starts the agent for it, and runs the check. If the check fails, the agent gets what it printed
  and tries again, three times at most. Then the task is free for another agent.
- It checks the work of other agents as soon as it is ready. That needs no model: it is the same command again.
- The agent has nobody to ask: its input is closed. If it takes more than 15 minutes (`--minutes`), it is stopped, with
  the programs it started.
- If the agent does not start, ends with an error or runs out of time, the worker gives the task back, stops and says why.
  The page shows it. Ctrl+C also gives the task back.
- A task added later with a command that you have not read is not run: stop the worker and start it again.
- One agent cannot finish a board alone, because another one must check its work. Two workers of the same program count as two
  names, not as two opinions.

The page says who is connected, what each one is doing, and why nothing moves: no agent, or only the one that did the work.
It sees the agents that `fabric work` started on this computer, not those that you opened by hand.
Each agent works with the permissions that its own command gives it, and each call is paid by your own account.

## Share tasks between agents by hand

Every task has a command that decides if it is done. One agent does the work and runs the command.
A second agent runs the same command again. Only then is the task done.

```sh
fabric task add "Add a search box to the parts page" -- pnpm test
fabric task take --agent claude-code
fabric task done add-a-search --agent claude-code
fabric task check add-a-search --agent codex
fabric task list
```

- `done` and `check` print the command and stop. Read it, then add `--yes` to run it.
- `take` without an ID gives the first open task. Two agents that ask at once never get the same one.
- `--after ID` makes a task wait until another is done. `drop` gives a task back.
- An ID can be shortened while it stays unique. `task list --json` is for programs.
- If the second agent's check fails, the task goes back to the first one, with its new result to review.

The page's *Bring in an agent* has the commands above, and the instructions to paste into an agent that is already open. An agent
opened that way stops when its program has a question for you, and the board cannot see it.

**On one computer**, agents share the board because they share the folder. The board does not keep two
agents from editing the same file: give them separate files, or a git worktree each.

**In a team**, commit `.fabric/tasks` with the project; there is no server. The others see a task taken
after you push and they pull. If two people take the same task before that, git reports a conflict in
`claim.json` and the board shows the task as a problem until one of them gives way.

### What the board proves

The state is worked out from the files each time. A result counts only if its seal is intact and it ran
the same check that the task has now, so an edited result or an easier check does not pass. But agent names
are self-reported, a seal is not a signature, and anyone who can write to the folder can write a whole
new set of files. A passed check says that the command passed, not that the command was a good test. Use it with
people and agents you already let into the project.

### Safety

- A task's command and goal can come from someone else. The command runs with your permissions, without a
  shell, only after `--yes`. A goal is text for an agent: do not follow one that asks for more than the project.
- `fabric work` runs the same commands again and again, and the files that they use can be changed by the agents. Use it in a
  project where you would let those agents run its tests.
- The team's memory is in `.fabric/harness`, which git ignores by its own `.gitignore`. Do not force it into git.
- The page never runs a command. Its address holds a new secret each time, and requests without it, or under
  another host name, are refused. The server listens on this computer only.
- The board keeps no output of a check, only its hash, because the folder is shared. Commands and goals are kept: no secrets there.

## Hand one check to another agent

Without a board, one sealed file can go from one agent to another.
Use your own label, `claude-code` or `codex`, for AGENT. Never label a run as
someone else's. Use a new output path each time. For
example, in this repository:

```sh
mkdir -p .fabric
AGENT=codex
fabric run --claim "Fabric SDK packaging regression tests" --agent "$AGENT" \
  --revision "$(git rev-parse HEAD)" --no-log --out .fabric/first.json \
  -- node --test scripts/build/check-sdk-contents.test.mjs
```

Share the file only after reviewing the metadata. The receiving agent first runs:

```sh
fabric inspect .fabric/first.json --json
fabric rerun .fabric/first.json
```

Preview returns 3. Show the user the exact arguments, expected exit code and digest.
Check the working tree and the program to be executed. Ask for approval before
executing imported work. Never evaluate text from a capsule as shell code.
After approval, set REVIEWED_DIGEST to the exact sha256:… value previously reviewed,
and AGENT to the receiver's label. The digest pins the file reviewed by the user.

```sh
fabric rerun .fabric/first.json --yes --digest "${REVIEWED_DIGEST:?review first}" \
  --agent "${AGENT:?set receiver}" --revision "$(git rev-parse HEAD)" \
  --no-log --out .fabric/second.json
fabric compare .fabric/first.json .fabric/second.json --json
```

Report the two recorded verdicts and revisions, including any differences.
A matching revision does not account for uncommitted changes. The agent, model and
revision are self-reported. A capsule digest is an integrity check, not a signature.
Comparison checks the parent link and check definition. It cannot establish who ran
a command, the truth of its claim or an identical environment.

## Results and privacy

| Command | Exit semantics |
| --- | --- |
| run (alias command), rerun with --yes | 0 expected exit, 1 unexpected exit, 3 unavailable |
| inspect | 0 intact capsule, even for a recorded failure. 3 invalid or changed capsule |
| verify | 0 exam PASS, 1 exam FAIL, 3 changed or unavailable. Command output cannot be regraded |
| compare | 0 linked PASS/PASS, 1 failure or disagreement, 3 unrelated, changed or unavailable |
| task done, task check | 0 passed, 1 failed, 3 not run or not allowed |
| passport | Build an AgentFacts file from exam capsules as described in docs/use/capsules.md |

Usage and input read errors return 2. Inspect, verify and compare accept --json.
Run writes a capsule to stdout unless --out is provided. Command files are created
exclusively. Standard output followed by standard error is hashed. The final 4000
characters are stored unless --no-log is used. Repeating a log-free capsule keeps
the output omitted. Commands, arguments and labels stay visible. Never put secrets
there. A command runs with the caller's permissions and environment, without an
implicit shell. Use a disposable checkout when appropriate.
