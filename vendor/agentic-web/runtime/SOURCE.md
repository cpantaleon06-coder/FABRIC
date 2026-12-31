# Source

This folder is the one tracked copy of the official Open Agentic Web browser runtime in
FABRIC. `scripts/site/runtime.mjs` copies it, unchanged, to `apps/web/public/runtime/` and
`apps/partner/runtime/` at build time; those two copies are not tracked.

## Origin

- **Copied from:** `skills/agentify-website/runtime/` in
  https://github.com/cognizant-ai-labs/agentic-web at commit
  `2775370b561495317472a1edaf879d1dbf28f353` (2026-12-24, "Merge pull request #390"),
  copied 2026-12-24.
- **Runtime version in FABRIC:** `2775370b5614`, the first 12 characters of that commit
  (`RUNTIME_VERSION` in `apps/web/src/Workbench.tsx`).
- **Its own base:** agentic-web's runtime is an edited copy of the
  [nsdeploy](https://github.com/cognizant-ai-lab/nsdeploy) browser runtime at nsdeploy
  commit `53a787cc23c774ec19ad287d3c61ae571ad9d334` (2026-11-11). `README.md` in this folder
  is agentic-web's own file: the "edits" it lists are agentic-web's edits to nsdeploy, not
  FABRIC's.

## Changes made by FABRIC

None. Every file except this `SOURCE.md` is byte-identical to upstream at the commit above.
`pnpm check` verifies this against a clone of agentic-web at that commit, and fails if any
file is missing, extra or changed. FABRIC needs no third-party patch: its own code goes in
the site files (`agent-manifest.json`, the network files, `site-actions.js`) and in
`packages/`.

## The generated bundle

`generated/agent-runner.bundle.js` (1,573,971 bytes, sha256
`c8851e5d28fc751d2ead9f809e66c60d2d3595ed80cb136e59f2219452974a61`) is loaded only by
`engine.js`'s `enableLangChain()`, for the optional LangChain runner (`?runner=langchain`).
The default runner does not load it.

- It is byte-identical to `nsdeploy/runtime/generated/agent-runner.bundle.js` at the
  nsdeploy commit above; agentic-web ships it unchanged.
- Its source is `langchain-runner.mjs` in this folder (byte-identical to nsdeploy's).
  nsdeploy builds it with `scripts/bundle-runner.mjs`: esbuild 0.28.2, entry
  `langchain-runner.mjs`, `bundle`, `platform: browser`, `format: esm`, `target: es2022`,
  `minify`, `legalComments: inline`, with `@langchain/core` 1.2.12 and `@langchain/openai`
  1.5.13 (nsdeploy `package.json`).
- Reproducibility: not verified. nsdeploy publishes no lockfile, so the versions of the
  packages those two depend on are not pinned, and FABRIC has not rebuilt it. FABRIC keeps
  the upstream file as it is, and the check above pins it by content.

## License

Apache 2.0, see `LICENSE.txt` (agentic-web and nsdeploy are both Apache 2.0; neither has a
NOTICE file at the commits above). FABRIC redistributes the files unchanged, with this
license and this notice. The bundle keeps the license comments esbuild found in the
packages it includes (for example JSON-Patch and js-sha256, both MIT); the full license
files of the bundled packages are not shipped upstream, and FABRIC cannot confirm the full
list of packages inside it.

## Updating

Copy the upstream folder over this one, keep this file, change the commit above and in
`RUNTIME_VERSION`, then run `pnpm check`.
