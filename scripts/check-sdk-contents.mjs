// Check Fabric's own npm payloads before importing either library in pack-check.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export function checkSdkContents(dir, pkg) {
  const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.equal(meta.name, "@fabric/" + pkg);
  assert.equal(meta.private, true, "Publication is disabled for the local alpha");
  for (const hook of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.ok(!Object.hasOwn(meta.scripts ?? {}, hook), `${meta.name}: unexpected ${hook} script`);
  }

  const allowed = new Set(["package.json", "README.md", "dist/LICENSE"]);
  const source = join(root, "packages", pkg, "src");
  for (const name of readdirSync(source)) {
    if (!name.endsWith(".ts") || name.endsWith(".d.ts") || name === "cli.ts") continue;
    const stem = name.slice(0, -3);
    allowed.add("dist/" + stem + ".js");
    allowed.add("dist/" + stem + ".d.ts");
  }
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
      assert.ok(allowed.delete(file),
        `${meta.name}: unexpected file ${file}`);
    }
  }
  visit(dir, "");
  assert.equal(allowed.size, 0, meta.name + ": missing files: " + [...allowed].join(", "));
  for (const file of extra) {
    const original = pkg === "core" ? join(source, file) : join(root, "vendor/agentic-web", file);
    const installed = readFileSync(join(dir, "dist", file));
    assert.ok(installed.equals(readFileSync(original)), `${meta.name}: packaged copy differs from ${file}`);
  }
  return meta;
}
