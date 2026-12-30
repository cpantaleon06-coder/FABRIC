import { stageSdk } from "./stage-sdk.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readdirSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSdkContents } from "./check-sdk-contents.mjs";

test("rejects unintended SDK files and lifecycle scripts", t => {
  const dir = mkdtempSync(join(tmpdir(), "fabric-contents-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = { name: "@fabric/core", private: true };
  const save = extra => writeFileSync(join(dir, "package.json"), JSON.stringify({ ...manifest, ...extra }));
  mkdirSync(join(dir, "dist"));
  for (const name of readdirSync(new URL("../packages/core/src/", import.meta.url))) {
    if (!name.endsWith(".ts") || name.endsWith(".d.ts") || name === "cli.ts") continue;
    for (const ext of [".js", ".d.ts"]) writeFileSync(join(dir, "dist", name.slice(0, -3) + ext), "");
  }
  for (const file of ["README.md", "dist/LICENSE"]) writeFileSync(join(dir, file), "");
  for (const file of ["capsule.schema.json", "vendor"]) {
    cpSync(new URL("../packages/core/src/" + file, import.meta.url), join(dir, "dist", file), { recursive: true });
  }
  const check = () => checkSdkContents(dir, "core");
  save({});
  assert.deepEqual(check(), manifest);
  const missing = join(dir, "dist/ledger.d.ts");
  rmSync(missing);
  assert.throws(check, /missing files: dist\/ledger.d.ts/);
  writeFileSync(missing, "");
  save({ private: false });
  assert.throws(check, /Publication/);
  save({ scripts: { postinstall: "echo unexpected" } });
  assert.throws(check, /postinstall/);
  save({});
  writeFileSync(join(dir, "dist/extra.js"), "");
  assert.throws(check, /unexpected file dist\/extra.js/);
  rmSync(join(dir, "dist/extra.js"));
  writeFileSync(join(dir, "dist/vendor/agentfacts_schema.json"), "{}");
  assert.throws(check, /packaged copy differs/);
  writeFileSync(join(dir, "dist/.env"), "");
  assert.throws(check, /unexpected file dist\/.env/);
});

test("a failed build preserves the last SDK and a successful rebuild excludes stale files", t => {
  const root = mkdtempSync(join(tmpdir(), "fabric-stage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const build = fn => stageSdk(root, "0.1.0-alpha.2", fn);
  const out = build(dir => writeFileSync(join(dir, "stale.tgz"), "old"));
  assert.throws(() => build(() => { throw new Error("failed build"); }), /failed build/);
  assert.equal(readFileSync(join(out, "stale.tgz"), "utf8"), "old");
  build(dir => writeFileSync(join(dir, "current.tgz"), "new"));
  assert.deepEqual(readdirSync(out), ["current.tgz"]);
});
