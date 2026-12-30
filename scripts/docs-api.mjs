// Pass the two public modules directly to TypeDoc. Its CLI glob expansion depends
// on a minimatch method removed in v11.
import { Application, ReflectionKind } from "typedoc";
import ts from "typescript";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const config = read("typedoc.json");
const app = await Application.bootstrap({ ...config, name: "Fabric SDK " + read("packages/core/package.json").version });
const inputs = ["core", "exec"].map(pkg => ({
  displayName: "@fabric/" + pkg, file: resolve("packages", pkg, "src/index.ts"),
}));
const program = ts.createProgram(inputs.map(i => i.file), app.options.getCompilerOptions());
const project = app.converter.convert(inputs.map(({ displayName, file }) => {
  const sourceFile = program.getSourceFile(file);
  assert.ok(sourceFile, file);
  return { displayName, program, sourceFile };
}));
app.validate(project);
await app.generateDocs(project, config.out);
assert.equal(app.logger.errorCount, 0);
for (const fn of ["verifyCapsule", "verifyReceipt"]) {
  assert.ok(project.getReflectionsByKind(ReflectionKind.Function).some(r => r.name === fn), fn);
}
