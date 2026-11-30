import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/*
 * Prepares a fake `crontab` (fake-crontab.mjs) in `folder` for tests and
 * rehearsals: crontab.mjs for ROTAPRESS_CRONTAB, and on POSIX systems bin/crontab,
 * an executable to put on PATH in place of the real program. The stand-in keeps
 * its crontab in folder/crontab.txt; `content` starts it with these bytes.
 * Callers run from the repository root. No import.meta: Playwright's TypeScript
 * loader reads this module as CommonJS.
 */

const program = resolve("tests", "release", "fake-crontab.mjs");

/**
 * @param {string} folder
 * @param {{ content?: string | Buffer | null, mode?: "available" | "unavailable" | "refuse-write" | "drop-write" | "hang" }} [options]
 */
export function crontabStandIn(folder, { content = null, mode = "available" } = {}) {
  mkdirSync(join(folder, "bin"), { recursive: true });
  const command = join(folder, "crontab.mjs");
  writeFileSync(command, `import ${JSON.stringify(pathToFileURL(program).href)};\n`);
  const executable = join(folder, "bin", "crontab");
  if (process.platform !== "win32") {
    writeFileSync(executable, `#!/bin/sh\nexec "${process.execPath}" "${command}" "$@"\n`);
    chmodSync(executable, 0o755);
  }
  const file = join(folder, "crontab.txt");
  if (content !== null) writeFileSync(file, content);
  const setMode = (next) => writeFileSync(join(folder, "mode.txt"), next);
  setMode(mode);
  return {
    /** For ROTAPRESS_CRONTAB. */
    command,
    /** A folder holding `crontab`, for PATH (POSIX only). */
    bin: join(folder, "bin"),
    file,
    read: () => (existsSync(file) ? readFileSync(file) : null),
    setMode,
    calls: () => (existsSync(join(folder, "calls.log"))
      ? readFileSync(join(folder, "calls.log"), "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
      : []),
  };
}
