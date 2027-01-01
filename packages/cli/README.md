# Fabric

Open the shared task board of a project, and record or repeat a check. Node 22.18+, Linux or macOS.
This is a development build, distributed separately from the SDK.

```sh
cd your-project
fabric open
fabric task add "Add a search box" -- npm test
fabric task take --agent claude-code
fabric task done ID --agent claude-code
fabric task check ID --agent codex
fabric work --agent codex -- codex exec -s workspace-write
```

`done` and `check` run nothing until you add `--yes`. The guide: https://github.com/cpantaleon06-coder/FABRIC/blob/main/docs/use/cli.md

One check, without a board:

```sh
fabric run --agent developer --no-log --out first.json --claim "Node starts" -- node --version
fabric inspect first.json --json
fabric rerun first.json
# After reviewing the command and its environment:
fabric rerun first.json --yes --agent reviewer --no-log --out second.json
fabric compare first.json second.json --json
```

Preview exits 3 and executes nothing. An intact capsule is not approval to run a command.
The command and arguments remain visible even with --no-log. Never pass secrets in them.
A repeat uses your working directory, environment and permissions. Keep credentials out of it.
Use `fabric verify` to regrade exam output. A command cannot be regraded from logs.
