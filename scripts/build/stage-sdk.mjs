// Replace the version as a unit. A previous directory may contain a consumer's own files.
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

export function stageSdk(root, version, build) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error("Invalid SDK version");
  const cache = join(root, ".cache");
  const base = join(root, "dist/sdk");
  mkdirSync(cache, { recursive: true });
  mkdirSync(base, { recursive: true });
  const target = join(base, version);
  const stage = mkdtempSync(join(cache, "sdk-stage-"));
  let previous;
  try {
    build(stage);
    if (existsSync(target)) {
      previous = join(mkdtempSync(join(cache, "sdk-backup-")), version);
      renameSync(target, previous);
      console.log("Previous SDK preserved at", previous);
    }
    try {
      renameSync(stage, target);
    } catch (error) {
      if (previous) renameSync(previous, target);
      throw error;
    }
    return target;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
