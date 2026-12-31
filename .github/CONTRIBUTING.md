# Contributing to Fabric

Use Node 22.18+ and pnpm 12.16.1. Start a topic branch from main and run:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm build
pnpm pack-check
pnpm docs:api
```

For a packaging change, add a regression in scripts/build/check-sdk-contents.test.mjs.
For a public API change, update the relevant package README, the SDK guide and the
consumer example. Run the [SDK quick start](../docs/use/sdk.md) outside the checkout.
For a change to an exam prompt or grader, bump its version and test old capsules.
Keep the upstream runtime unchanged. Run `pnpm networks` after editing the main network.

Branches are short-lived: one per change, from `main`, deleted after the merge.

Open a pull request describing the observed behavior, the fix and the tests run.
Use synthetic data. Keep credentials and real user records out of examples and logs.
Report sensitive issues through [the private reporting process](SECURITY.md).

To prepare assets on Linux, run `pnpm sdk:release` from a clean checkout with Bash,
zip and sha256sum. The printed directory contains SDK and API ZIPs, the source commit
and checksums for all three files. Verify the commit against the intended tag.
This command runs in CI and never publishes. A maintainer reviews the archives and
the successful CI run before creating a GitHub prerelease.
