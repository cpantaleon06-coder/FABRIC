# @fabric/core

Create, validate and re-grade portable records of agent work. ESM with TypeScript declarations for Node 22.18+. Install the local alpha archive from the Fabric SDK bundle.

```sh
npm install ./fabric-core-0.1.0-alpha.2.tgz
```

Save this as `grade.mjs` and run `node grade.mjs`. It needs no model or credentials.

```js
import { EXAMS } from "@fabric/core";
const lookup = EXAMS.find(e => e.id === "E2-lookup" && e.version === 2);
const output = { sku: "QK-12", unit_price_cents: 4250, supplier: "Brannock & Vale" };
console.log(lookup.grade(JSON.stringify(output)).verdict); // PASS
```

To read a capsule from another system, call `await verifyCapsule(data)`. Check both
`ok` (schema) and `intact` (digest) before passing `capsule` to `await regrade(capsule)`.
An intact digest alone cannot identify the author. A missing exam version or absent output
returns `CANNOT CHECK`. Command capsules require a separate, explicitly authorized run.

The JSON Schema is available at `@fabric/core/capsule.schema.json`. The source CLI is separate.
See the SDK bundle README or `docs/use/sdk.md` in the source tree.
Apache-2.0. The AgentFacts schema source is recorded in `dist/vendor/SOURCE.md`.
