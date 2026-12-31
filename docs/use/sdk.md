# Fabric SDK · 0.1.0-alpha.2

Use Fabric from an existing Node project without running the website. The SDK ships as two
local npm archives. Public registry installation by package name is not supported for this build.

| Package | Use it for | Install |
| --- | --- | --- |
| `@fabric/core` | Grade recorded output, check capsule integrity, compare runs and build passports | Core archive alone |
| `@fabric/exec` | Inspect networks, evaluate compatibility and check signed execution receipts | Both archives from the same build |

## First run

Use Node.js 22.18 or newer with ESM. If you have the SDK ZIP, extract it into a new
directory. If you have a source checkout, run `pnpm install --frozen-lockfile` and
`pnpm sdk:pack` at its root with pnpm 12.16.1, then open `dist/sdk/0.1.0-alpha.2/`.
The steps below start in the directory containing the two archives.

```sh
# On Linux. On macOS use shasum -a 256 -c SHA256SUMS.
sha256sum -c SHA256SUMS
npm init -y
npm install --ignore-scripts ./fabric-core-0.1.0-alpha.2.tgz ./fabric-exec-0.1.0-alpha.2.tgz
node quickstart.mjs
```

For an existing app, copy both archives into the app directory, skip `npm init` and
run the same install command. Keep the archives at the paths recorded in the lockfile
for future installs. npm needs registry access or a populated cache for Ajv and its dependencies.
The examples run locally after installation. Checksums detect changed files when compared
against a known copy of the checksum list.

Expected output from the synthetic example, which makes zero model calls:

```text
E2 v2: PASS
Signature verified
Changed price detected
```

## Verify work from another system

Choose the check that matches the input. All imports below use the public package roots.
The SDK includes TypeScript declarations. For a strict consumer, use NodeNext module
resolution, a modern ECMAScript target and the ES2022 and DOM libraries. The SDK uses
Web Crypto and Fetch types. Use an ESM project for the included TypeScript sample.

### Work capsule

```js
import { verifyCapsule, regrade } from "@fabric/core";

export async function readCapsule(data) {
  const v = await verifyCapsule(data);
  if (!v.ok) throw new Error(v.errors.join(", "));
  if (!v.intact) throw new Error("Changed capsule");
  const grade = await regrade(v.capsule);
  return { claimed: v.capsule.result.verdict, observed: grade.verdict, reason: grade.reason };
}
```

- `verifyCapsule(unknown)` checks the schema and digest. Anyone able to edit a document
  can compute a new digest. Keep issuer trust separate.
- `regrade(capsule)` applies the current fixed grader to the recorded output. It does
  not contact a model or run a shell command. `PASS` and `FAIL` describe that output.
  `CANNOT CHECK` means the check is unavailable, for example E2 v1 under E2 v2,
  a missing answer or a command capsule. Preserve this third state in your application.
- `capsuleFromExamRun(exam, run, setup)` records a run. Supply the actual answer,
  usage and tool evidence. See `quickstart.mjs` for a deliberately synthetic fixture.
  Its separate signature over the digest is an example, not a field in the capsule schema.
- Import `@fabric/core/capsule.schema.json` with a JSON import attribute for external
  schema tooling. Use `check-capsule.ts` for a typed consumer that also checks issuers.

### Execution receipt

Download a receipt from **Run and verify** in Fabric. Use a local file path.

```sh
node verify-receipt.mjs receipt.json
# Require the key ID obtained separately from the issuer.
node verify-receipt.mjs receipt.json "$EXPECTED_KEY_ID"
```

The script prints `valid`, `problems`, `notes` and `signer`. Exit code 0 means the
requested consistency and optional issuer checks succeeded. Code 1 means a check failed.
Code 2 means a usage error or a file that could not be read, parsed or processed. Without an expected key,
an unsigned consistent receipt can pass. A valid signature identifies a key. Decide
which keys to trust independently of the incoming document. Check the recorded result
and any independent evidence separately before accepting a claim.

### Inspect a network

```js
import { OriginGate, probeSite } from "@fabric/exec";

export async function inspectApprovedSite(url, approvedOrigins) {
  const gate = new OriginGate(origin => approvedOrigins.has(origin));
  return probeSite(url, gate.fetch);
}
```

This example makes real HTTP requests to the origins in the supplied Set. Pass exact
origins such as `new Set(["https://fabric-kestrel.pages.dev"])`. Review the list before
use. Redirects are blocked. Inspect `manifest.status`, network validation results and
`passport.status` separately. Discovery reports the publisher's scores. It does not
independently reproduce those runs. Browser execution additionally requires the host's
runtime and site actions. The archive bundles only the parser and validator dependencies.

## Troubleshooting and maintenance

| Symptom | Action |
| --- | --- |
| npm looks for core in a registry | Install both matching local archives in a single command. |
| Node rejects imports | Check the Node version and use a .mjs file or an ESM package. |
| TypeScript cannot resolve browser types | Include DOM in the compiler libraries alongside ES2022. |
| An intact capsule disagrees with its claim | Preserve both verdicts and review the stored output and exam version. |
| A site is unreadable | Check the final URL, approved origins and browser CORS policy. |

In a source checkout, `pnpm pack-check` runs the isolated installation and consumer
tests and discards the temporary project. `pnpm sdk:pack` retains the exact archives tested.
The standalone CLI has its own archive. See docs/use/cli.md in the source checkout. Package publishing stays disabled for this alpha.
The archive version tracks the software. The capsule schema version and each exam's
version are separate compatibility checks.

Both packages include Apache-2.0 in `dist/LICENSE`. Core records the AgentFacts schema
origin in `dist/vendor/SOURCE.md`. Exec includes the upstream runtime license and revision
in `dist/runtime/`. For deeper reference in the repository, see `docs/use/capsules.md`,
`docs/design/exec.md`, `docs/design/discovery.md` and `docs/design/architecture.md`.

## API reference and release files

Download the SDK ZIP and the separate API reference ZIP from the GitHub prerelease.
Compare the download hashes against the release SHA256SUMS file from a trusted copy.
Extract the reference and open index.html. The two module pages list the public functions,
interfaces and types. Build the reference from source with `pnpm docs:api` in the repository root.
Open `dist/api/index.html` after the build.

Alpha.2 keeps the same capsule format and E2 v2 grader as alpha.1. Replace both archives
together and update the consuming application's lockfile. A successful `pnpm sdk:pack`
replaces the version directory with a fresh set of files and moves the previous directory
to the printed backup path under `.cache/`. Keep your application outside the build directory.
