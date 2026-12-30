// Check Fabric's own npm payloads before importing either library in pack-check.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function checkSdkContents(dir, pkg) {
  const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.equal(meta.name, "@fabric/" + pkg);
  assert.equal(meta.private, true, "Publication is disabled for the local alpha");
  for (const hook of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.ok(!Object.hasOwn(meta.scripts ?? {}, hook), `${meta.name}: unexpected ${hook} script`);
  }

  const allowed = new Set(["package.json", "README.md", "dist/LICENSE"]);
  const extra = pkg === "core"
    ? ["capsule.schema.json", "vendor/agentfacts_schema.json", "vendor/SOURCE.md"]
    : ["runtime/LICENSE.txt", "runtime/SOURCE.md", "runtime/hocon.js", "runtime/kernel.js",
       "runtime/model.js", "runtime/remote.js", "runtime/generated/graph.gen.mjs", "runtime/generated/validation.gen.mjs"];
  for (const file of extra) allowed.add("dist/" + file);

  function visit(folder, prefix) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = prefix + entry.name;
      if (entry.isDirectory()) {
        // npm may nest resolved dependencies here. They are separate packages.
        if (file !== "node_modules") visit(join(folder, entry.name), file + "/");
        continue;
      }
      assert.ok(entry.isFile(), `${meta.name}: unexpected link or special file ${file}`);
      assert.ok(allowed.has(file) || /^dist\/[a-z][a-z0-9-]*\.(js|d\.ts)$/.test(file),
        `${meta.name}: unexpected file ${file}`);
    }
  }
  visit(dir, "");
  return meta;
}
