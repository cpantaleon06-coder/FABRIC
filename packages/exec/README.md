# @fabric/exec

Inspect Open Agentic Web networks, evaluate runtime compatibility and verify execution receipts.
ESM with TypeScript declarations for Node 22.18+. Install both local archives together.

```sh
npm install ./fabric-core-0.1.0-alpha.2.tgz ./fabric-exec-0.1.0-alpha.2.tgz
```

Save this as `check.mjs`. Run `node check.mjs receipt.json` with a receipt downloaded from Fabric.

```js
import { readFile } from "node:fs/promises";
import { verifyReceipt } from "@fabric/exec";
const data = JSON.parse(await readFile(process.argv[2], "utf8"));
const check = await verifyReceipt(data);
console.log(check.valid, check.signer, check.problems);
if (!check.valid) process.exitCode = 1;
```

A consistent unsigned record can be valid. To require a known issuer, pass
`{ trustedKeys: [expectedKeyId] }` and require both `check.valid` and
`check.signer?.trusted === true`. Obtain that ID independently. A signature alone cannot
establish whether the agent gave a correct answer.

See the SDK bundle README or `docs/use/sdk.md` in the source tree.
Apache-2.0. The bundled runtime subset has its source and license in `dist/runtime/`.
