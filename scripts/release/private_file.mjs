import { randomBytes } from "node:crypto";
import { chmodSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

/*
 * Atomic private files in the data folder. Node built-ins only and no module-level
 * paths, so the website bundles it beside the scheduled task's modules.
 */

/** Atomically writes a private file (temporary file, then rename). */
export function writePrivate(path, content) {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600, flag: "wx" });
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
  chmodSync(path, 0o600);
}
