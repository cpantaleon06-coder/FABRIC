// Publish the official runtime to both sites from its one tracked copy, and check it.
//
//   node scripts/site/runtime.mjs            copy vendor/agentic-web/runtime/ to apps/web/public/runtime/
//                                       and apps/partner/runtime/, then check both
//   node scripts/site/runtime.mjs --check DIR...   check that each DIR holds exactly the vendored files
//
// The two copies are build output (in .gitignore). Each site serves its own copy at /runtime/ on
// its own origin, as a real host would. The check fails when a copy has a missing, extra or
// changed file, so neither site can drift from the vendored runtime.
import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const VENDORED = path.join(ROOT, "vendor/agentic-web/runtime");
export const TARGETS = [path.join(ROOT, "apps/web/public/runtime"), path.join(ROOT, "apps/partner/runtime")];

// Relative path -> sha256 of every file under dir.
export function digests(dir) {
  const out = {};
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    out[path.relative(dir, file).split(path.sep).join("/")] = createHash("sha256").update(readFileSync(file)).digest("hex");
  }
  return out;
}

// The problems that make dir differ from the vendored runtime; none means it matches.
export function differences(dir, source = VENDORED) {
  if (!existsSync(dir)) return [`${dir} does not exist`];
  const want = digests(source), have = digests(dir);
  return [
    ...Object.keys(want).filter((f) => !(f in have)).map((f) => `missing ${f}`),
    ...Object.keys(have).filter((f) => !(f in want)).map((f) => `extra ${f}`),
    ...Object.keys(want).filter((f) => f in have && have[f] !== want[f]).map((f) => `changed ${f}`),
  ].sort();
}

export function check(dirs) {
  const problems = dirs.flatMap((d) => differences(d).map((p) => `${path.relative(ROOT, d) || d}: ${p}`));
  if (problems.length) throw new Error(`The runtime does not match ${path.relative(ROOT, VENDORED)}:\n  ${problems.join("\n  ")}`);
}

export function publish(targets = TARGETS) {
  for (const t of targets) {
    rmSync(t, { recursive: true, force: true }); // no stale file survives a vendor update
    cpSync(VENDORED, t, { recursive: true });
  }
  check(targets);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--check") check(args.slice(1).map((d) => path.resolve(d)));
    else publish();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
