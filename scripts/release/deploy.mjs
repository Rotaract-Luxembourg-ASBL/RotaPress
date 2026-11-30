import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { applyMariaDbMigrations } from "../mariadb/migrations.mjs";
import { createBackup } from "./backup.mjs";
import { dataDirectory, dataFiles, readSettings } from "./settings.mjs";

/*
 * Host side of an automated deployment (.github/workflows/deploy-dev.yml), run from
 * the newly extracted release. Layout under --app-path: releases/<name>/ and the
 * `current` symlink that the hosting panel uses as the application root.
 *   activate --app-path <dir> --staged <dir>  back up, migrate, switch, restart
 *   rollback --app-path <dir>                 switch back if no migration ran
 * The staged release is extracted beside the live one and moved into place, so a
 * re-run never replaces the active folder. Migrations are forward-only: after one
 * ran, recovery restores the backup.
 */

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "app-path": { type: "string" }, staged: { type: "string" } },
});
const appPath = resolve(values["app-path"] ?? "");
const current = join(appPath, "current");
const statePath = join(appPath, "deploy-state.json");

const releaseOf = (directory) => {
  const manifest = JSON.parse(readFileSync(join(directory, "RELEASE.json"), "utf8"));
  if (manifest.engine !== "mariadb" || !/^[0-9a-f]{40}$/u.test(manifest.commit ?? "") ||
      !/^rotapress-[0-9A-Za-z.-]+-mariadb$/u.test(manifest.name ?? ""))
    throw new Error("This folder is not a RotaPress MariaDB release.");
  return manifest;
};
const target = () => (existsSync(current) && lstatSync(current).isSymbolicLink() ? resolve(appPath, readlinkSync(current)) : null);

/** Atomically points `current` at a release and asks Passenger to restart it. */
function switchTo(release) {
  const temporary = join(appPath, `current.${process.pid}`);
  rmSync(temporary, { force: true });
  symlinkSync(release, temporary, "dir");
  renameSync(temporary, current);
  mkdirSync(join(release, "tmp"), { recursive: true });
  writeFileSync(join(release, "tmp", "restart.txt"), `${new Date().toISOString()}\n`);
}

async function activate() {
  const staged = resolve(values.staged ?? "");
  const manifest = releaseOf(staged);
  const release = join(appPath, "releases", manifest.name);
  const previous = target();
  const discardStaging = () => rmSync(dirname(staged), { recursive: true, force: true });
  if (previous === release) {
    discardStaging();
    return { activated: manifest.name, commit: manifest.commit, unchanged: true };
  }
  const files = dataFiles(dataDirectory());
  if (!existsSync(files.runtime) || !existsSync(files.migrator))
    throw new Error("Install RotaPress through /install before automated deployments.");
  const migratorUrl = readSettings(files.migrator).MIGRATION_DATABASE_URL;
  const backup = await createBackup({ files, migratorUrl, release: manifest });
  const state = { previous, release, commit: manifest.commit, backup: backup.folder, applied: [], switched: false };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  state.applied = await applyMariaDbMigrations(migratorUrl);
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  // Move the staged release into place only now: this process runs from it, and the
  // database driver loads modules lazily. Only Node built-ins are used after this.
  // A leftover folder of this name (an earlier failed run) is not live; replace it.
  mkdirSync(join(appPath, "releases"), { recursive: true });
  rmSync(release, { recursive: true, force: true });
  renameSync(staged, release);
  discardStaging();
  switchTo(release);
  state.switched = true;
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  // Keep the active, previous and two newest other releases.
  const keep = new Set([release, previous].filter(Boolean));
  const others = readdirSync(join(appPath, "releases"))
    .map((name) => join(appPath, "releases", name))
    .filter((path) => !keep.has(path) && existsSync(join(path, "RELEASE.json")))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const old of others.slice(2)) rmSync(old, { recursive: true, force: true });
  return { activated: basename(release), commit: manifest.commit, previous: previous && basename(previous), applied: state.applied, backup: backup.folder };
}

function rollback() {
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  if (state.applied.length)
    throw new Error(`Database migrations ran (${state.applied.join(", ")}); restore ${state.backup} with the previous release instead.`);
  if (!state.previous) throw new Error("There is no previous release to return to.");
  switchTo(state.previous);
  return { restored: basename(state.previous) };
}

try {
  if (!values["app-path"]) throw new Error("Pass --app-path.");
  const result = positionals[0] === "activate" ? await activate() : positionals[0] === "rollback" ? rollback() : null;
  if (!result) throw new Error("Use activate or rollback.");
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  // Our refusals are actionable; driver and system errors print only their code.
  const own = error instanceof Error && !("code" in error) && !("errno" in error);
  process.stderr.write(`${own ? error.message : `Deployment stopped (${String(error?.code ?? "UNKNOWN")}).`}\n`);
  process.exitCode = 1;
}
