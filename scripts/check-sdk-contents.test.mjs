import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSdkContents } from "./check-sdk-contents.mjs";

test("rejects unintended SDK files and lifecycle scripts", t => {
  const dir = mkdtempSync(join(tmpdir(), "fabric-contents-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = { name: "@fabric/core", private: true };
  const save = extra => writeFileSync(join(dir, "package.json"), JSON.stringify({ ...manifest, ...extra }));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/index.js"), "");
  const check = () => checkSdkContents(dir, "core");
  save({});
  assert.deepEqual(check(), manifest);
  save({ private: false });
  assert.throws(check, /Publication/);
  save({ scripts: { postinstall: "echo unexpected" } });
  assert.throws(check, /postinstall/);
  save({});
  writeFileSync(join(dir, "dist/.env"), "");
  assert.throws(check, /unexpected file dist\/.env/);
});
