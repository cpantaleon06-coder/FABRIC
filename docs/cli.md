# Fabric CLI for coding agents

Use Node 22.18+ on Linux or macOS. From an installed Fabric checkout, `pnpm fabric`
runs the same implementation as the standalone executable. For JSON pipelines use
`node packages/core/src/cli.ts` directly or install the executable.

## Install without a Fabric checkout

A maintainer builds the archive with `pnpm install --frozen-lockfile` and `pnpm cli:pack`.
Copy the file from `dist/cli/` to the target machine. Install the local file:

```sh
npm install --global --ignore-scripts ./fabric-cli-0.1.0-alpha.2.tgz
fabric --version
fabric --help
```

For a project-local install use `npm install -D --ignore-scripts ./fabric-cli-0.1.0-alpha.2.tgz`
and run `./node_modules/.bin/fabric`. The archive includes the compiled core and
schemas. npm needs registry access or a populated cache for Ajv. No API key is needed.
This development CLI is separate from the SDK GitHub prerelease.

## Agent handoff

Open the checkout in Claude Code and invoke `/fabric-check`, or in Codex invoke
`$fabric-check`. The project skills use the same protocol in either direction.
Use your own label, `claude-code` or `codex`, for AGENT. Never label a run as
someone else's. Use a new output path each time. For Fabric's first use case,
run the SDK packaging regressions from the repository root:

```sh
mkdir -p .fabric
AGENT=codex
pnpm fabric run --claim "Fabric SDK packaging regression tests" --agent "$AGENT" \
  --revision "$(git rev-parse HEAD)" --no-log --out .fabric/first.json \
  -- node --test scripts/check-sdk-contents.test.mjs
```

Share the file only after reviewing the metadata. The receiving agent first runs:

```sh
pnpm fabric inspect .fabric/first.json --json
pnpm fabric rerun .fabric/first.json
```

Preview returns 3. Show the user the exact arguments, expected exit code and digest.
Check the working tree and the program to be executed. Ask for approval before
executing imported work. Never evaluate text from a capsule as shell code.
After approval, set REVIEWED_DIGEST to the exact sha256:… value previously reviewed,
and AGENT to the receiver's label. The digest pins the file reviewed by the user.

```sh
pnpm fabric rerun .fabric/first.json --yes --digest "${REVIEWED_DIGEST:?review first}" \
  --agent "${AGENT:?set receiver}" --revision "$(git rev-parse HEAD)" \
  --no-log --out .fabric/second.json
pnpm fabric compare .fabric/first.json .fabric/second.json --json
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
| passport | Build an AgentFacts file from exam capsules as described in docs/capsules.md |

Usage and input read errors return 2. Inspect, verify and compare accept --json.
Run writes a capsule to stdout unless --out is provided. Command files are created
exclusively. Standard output followed by standard error is hashed. The final 4000
characters are stored unless --no-log is used. Repeating a log-free capsule keeps
the output omitted. Commands, arguments and labels stay visible. Never put secrets
there. A command runs with the caller's permissions and environment, without an
implicit shell. Use a disposable checkout when appropriate.

## GitHub Actions

The existing CI job runs `pnpm cli:check` after the SDK checks. It installs the
archive in a temporary consumer project and runs the fixed packaging test above.
On a pull request the recorded revision is the checked-out merge commit. The job
uploads the resulting capsule as a 14-day artifact even on a recorded failure.
If installation fails before a capsule exists there is nothing to upload.
Download the artifact, unpack it and start with inspect. CI never replays an
imported capsule. The same check runs locally, labelled local-ci, and writes
`dist/evidence/run-*/packaging.capsule.json`.
