# Changelog

## Unreleased

- Add `runTeam`, `assessTeam`, `buildTeamReport` and `verifyTeamReport` to `@fabric/exec`: a team of agents
  under one budget of model calls, with sessions that resume and a report that can be checked (`docs/team.md`).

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
