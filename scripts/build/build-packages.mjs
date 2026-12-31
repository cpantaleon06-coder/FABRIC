// Builds @fabric/core and @fabric/exec to dist/ so they work outside this repo (pnpm pack runs
// it). Inside the repo the apps, bench and tests keep using src/ directly.
//
//   node scripts/build/build-packages.mjs
//
// @fabric/exec reuses the official runtime's parser and validator. In the repo it imports them
// from vendor/agentic-web/runtime/; the build copies those files, unchanged and with their license
// and SOURCE.md, into dist/runtime/ and points the import there.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const tsc = join(root, "apps/web/node_modules/.bin/tsc");
const RUNTIME = join(root, "vendor/agentic-web/runtime");
const FROM_SRC = "../../../vendor/agentic-web/runtime/";

for (const pkg of ["core", "exec"]) {
  const dist = join(root, "packages", pkg, "dist");
  rmSync(dist, { recursive: true, force: true });
  execFileSync(tsc, ["-p", join(root, "packages", pkg, "tsconfig.build.json")], { stdio: "inherit" });
  cpSync(join(root, "LICENSE"), join(dist, "LICENSE"));
  if (pkg === "core") {
    // tsc reformats imported JSON. Ship the reviewed schema files byte for byte.
    for (const file of ["capsule.schema.json", "vendor/agentfacts_schema.json", "vendor/SOURCE.md"]) {
      cpSync(join(root, "packages/core/src", file), join(dist, file));
    }
  }
  // tsc rewrites ".ts" imports in the JavaScript it emits, not in the declarations.
  for (const f of readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith(".d.ts"))) {
    const file = join(dist, f);
    writeFileSync(file, readFileSync(file, "utf8").replace(/(from\s*["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2"));
  }
}

// The runtime files the exec build imports, and every file they import in turn.
const dist = join(root, "packages/exec/dist");
const imports = (text) => [...text.matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]);
const todo = [];
for (const name of readdirSync(dist).filter((f) => f.endsWith(".js"))) {
  const file = join(dist, name);
  const text = readFileSync(file, "utf8");
  if (!text.includes(FROM_SRC)) continue;
  for (const spec of imports(text)) if (spec.startsWith(FROM_SRC)) todo.push(spec.slice(FROM_SRC.length));
  writeFileSync(file, text.replaceAll(FROM_SRC, "./runtime/"));
}
const copied = new Set();
while (todo.length) {
  const rel = todo.pop();
  if (copied.has(rel)) continue;
  const src = join(RUNTIME, rel);
  if (!existsSync(src)) throw new Error(`runtime file ${rel} is imported but missing`);
  copied.add(rel);
  mkdirSync(dirname(join(dist, "runtime", rel)), { recursive: true });
  cpSync(src, join(dist, "runtime", rel));
  for (const spec of imports(readFileSync(src, "utf8"))) todo.push(relative(RUNTIME, join(dirname(src), spec)));
}
for (const notice of ["LICENSE.txt", "SOURCE.md"]) cpSync(join(RUNTIME, notice), join(dist, "runtime", notice));

// Nothing built may still point into the repo.
for (const pkg of ["core", "exec"]) {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const f of walk(join(root, "packages", pkg, "dist"))) if (/\.(js|mjs|d\.ts)$/.test(f) && readFileSync(f, "utf8").match(/apps\/web|vendor\/agentic-web/)) throw new Error(`${relative(root, f)} still points into the repo`);
}
console.log(`Built @fabric/core and @fabric/exec, with ${copied.size} runtime files: ${[...copied].sort().join(", ")}.`);
