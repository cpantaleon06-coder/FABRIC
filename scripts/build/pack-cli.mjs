// Package packages/cli as one archive: the command, the built library, both sites, the team harness and the site server.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = name => readFileSync(join(root, name), "utf8");
const core = JSON.parse(read("packages/core/package.json"));
const out = join(root, "dist/cli");
const tmp = mkdtempSync(join(tmpdir(), "fabric-cli-"));
try {
  execFileSync(process.execPath, ["scripts/build/build-packages.mjs"], { cwd: root, stdio: "inherit" });
  cpSync(join(root, "packages/core/dist"), join(tmp, "dist"), { recursive: true });
  for (const name of ["cli", "open", "harness", "tasks"]) {
    const source = read(`packages/cli/src/${name}.ts`).replace('"@fabric/core"', '"./index.js"').replace(/from "\.\/(\w+)\.ts"/g, 'from "./$1.js"');
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
    writeFileSync(join(tmp, `dist/${name}.js`), name === "cli" ? "#!/usr/bin/env node\n" + js.outputText : js.outputText, { mode: 0o755 });
  }
  // What fabric open serves: both built sites, by the challenge's own server.
  execFileSync("pnpm", ["build"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  cpSync(join(root, "apps/web/dist"), join(tmp, "web"), { recursive: true });
  cpSync(join(root, "apps/partner"), join(tmp, "partner"), { recursive: true });
  cpSync(join(root, "packages/harness"), join(tmp, "harness"), { recursive: true, filter: (f) => !/\/(tests|__pycache__)$/.test(f) });
  cpSync(join(root, "scripts/check/serve_site.mjs"), join(tmp, "serve_site.mjs"));
  cpSync(join(root, "LICENSE"), join(tmp, "LICENSE"));
  writeFileSync(join(tmp, "package.json"), JSON.stringify({
    name: "@fabric/cli", version: core.version, private: true, type: "module",
    bin: { fabric: "dist/cli.js" }, engines: core.engines, license: core.license,
    dependencies: core.dependencies, files: ["dist", "web", "partner", "harness", "serve_site.mjs"],
  }, null, 2));
  writeFileSync(join(tmp, "README.md"), read("packages/cli/README.md"));
  mkdirSync(out, { recursive: true });
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out, "--silent"], { cwd: tmp, stdio: "inherit" });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
