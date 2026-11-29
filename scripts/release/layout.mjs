import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

/*
 * The stable application folder of a shared-hosting installation. The hosting
 * panel's application root never changes; updates add a release and change only
 * the pointer file:
 *   <root>/server.js         bootstrap startup file (starts the current release)
 *   <root>/rotapress.mjs     bootstrap operator commands (forwards to the current release)
 *   <root>/current.json      {"release": "<name>"}, replaced atomically
 *   <root>/releases/<name>/  complete releases
 *   <root>/incoming/         downloads and staging, removed after each update
 *   <root>/tmp/restart.txt   Passenger restarts the application when it changes
 * A plain file instead of a symlink works with File Manager and every platform.
 */

export const releaseNamePattern = /^rotapress-[0-9A-Za-z.-]+-mariadb$/u;

/** The release named by `current.json`, or null when the folder has none. */
export function readCurrent(root) {
  const pointer = join(root, "current.json");
  if (!existsSync(pointer)) return null;
  const name = JSON.parse(readFileSync(pointer, "utf8"))?.release;
  if (typeof name !== "string" || !releaseNamePattern.test(name))
    throw new Error("current.json does not name a RotaPress MariaDB release.");
  return name;
}

/** Points the folder at a release that is already in releases/. */
export function pointTo(root, name) {
  if (!releaseNamePattern.test(name) || !existsSync(join(root, "releases", name, "RELEASE.json")))
    throw new Error("The release to activate is missing from releases/.");
  const pointer = join(root, "current.json");
  const temporary = `${pointer}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ release: name })}\n`, { flag: "wx" });
  try {
    renameSync(temporary, pointer);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

/** Asks Passenger (cPanel, Plesk) to start a fresh process on the next request. */
export function requestRestart(appRoot) {
  mkdirSync(join(appRoot, "tmp"), { recursive: true });
  writeFileSync(join(appRoot, "tmp", "restart.txt"), `${new Date().toISOString()}\n`);
}

/**
 * Where a release runs from: inside a stable folder (releases/<name>/ beside
 * current.json) or as the application root itself (releases before automatic
 * updates, uploaded and selected in the hosting panel).
 * @returns {{ stable: true, root: string, appRoot: string, current: string | null }
 *   | { stable: false, root: null, appRoot: string, current: null }}
 */
export function layoutOf(releaseRoot) {
  const folder = resolve(releaseRoot);
  const root = dirname(dirname(folder));
  if (basename(dirname(folder)) === "releases" && existsSync(join(root, "current.json")))
    return { stable: true, root, appRoot: root, current: readCurrent(root) };
  return { stable: false, root: null, appRoot: folder, current: null };
}

/** Reads and checks a release's RELEASE.json. */
export function releaseManifest(directory) {
  const manifest = JSON.parse(readFileSync(join(directory, "RELEASE.json"), "utf8"));
  if (manifest.engine !== "mariadb" || !/^[0-9a-f]{40}$/u.test(manifest.commit ?? "") ||
      !releaseNamePattern.test(manifest.name ?? "") || typeof manifest.version !== "string" ||
      !Array.isArray(manifest.migrations))
    throw new Error("This folder is not a RotaPress MariaDB release.");
  return manifest;
}
