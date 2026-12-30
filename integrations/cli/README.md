# Fabric CLI

Install this local archive with Node 22.18+ using
`npm install --global --ignore-scripts ./fabric-cli-0.1.0-alpha.2.tgz`.
The executable is `fabric`. This is a development build, distributed separately from the SDK.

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
