// Package the existing CLI with built core, including schemas and notices.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = name => readFileSync(join(root, name), "utf8");
const core = JSON.parse(read("packages/core/package.json"));
const out = join(root, "dist/cli");
const tmp = mkdtempSync(join(tmpdir(), "fabric-cli-"));
try {
  execFileSync(process.execPath, ["scripts/build-packages.mjs"], { cwd: root, stdio: "inherit" });
  cpSync(join(root, "packages/core/dist"), join(tmp, "dist"), { recursive: true });
  const source = read("packages/core/src/cli.ts").replace('from "./index.ts"', 'from "./index.js"');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  writeFileSync(join(tmp, "dist/cli.js"), "#!/usr/bin/env node\n" + js.outputText, { mode: 0o755 });
  writeFileSync(join(tmp, "package.json"), JSON.stringify({
    name: "@fabric/cli", version: core.version, private: true, type: "module",
    bin: { fabric: "dist/cli.js" }, engines: core.engines, license: core.license,
    dependencies: core.dependencies, files: ["dist"],
  }, null, 2));
  writeFileSync(join(tmp, "README.md"), read("integrations/cli/README.md"));
  mkdirSync(out, { recursive: true });
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out, "--silent"], { cwd: tmp, stdio: "inherit" });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
