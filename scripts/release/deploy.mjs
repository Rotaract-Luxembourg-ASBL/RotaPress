import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { applyMariaDbMigrations } from "../mariadb/migrations.mjs";
import { createBackup } from "./backup.mjs";
import { checkEmailSettings, importEmailSettings } from "./email_import.mjs";
import { pointTo, readCurrent, releaseManifest, requestRestart } from "./layout.mjs";
import { dataDirectory, dataFiles, readSettings } from "./settings.mjs";

/*
 * Activates a release in the stable application folder (layout.mjs), run from the
 * newly extracted release by the updater (automatic updates) or by the
 * maintainers' Deploy dev workflow:
 *   activate --app-path <dir> --staged <dir> [--reason update|deploy]
 *                                 back up, migrate, move into releases/, switch, restart
 *   rollback --app-path <dir>     switch back if no migration ran
 * The staged release is extracted beside the live one and moved into place, so a
 * re-run never replaces the active folder. Migrations are forward-only: after one
 * ran, recovery restores the backup. A retry of the same release keeps the backup
 * taken before its first attempt.
 */

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "app-path": { type: "string" }, staged: { type: "string" }, reason: { type: "string", default: "deploy" } },
});
const appPath = resolve(values["app-path"] ?? "");
const statePath = join(appPath, "deploy-state.json");
const readState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : null);
const saveState = (state) => writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

/** The incoming/extract.* folder holding a staged release, removed once it moved. */
function stagingFolder(staged) {
  const incoming = join(appPath, "incoming");
  const inside = relative(incoming, staged);
  if (!inside || inside.startsWith("..") || resolve(incoming, inside) !== staged) return null;
  return join(incoming, inside.split(sep)[0]);
}

/** A first activation in an empty folder also places the bootstrap startup files. */
function placeBootstrap(release) {
  for (const [source, target] of [["server.cjs", "server.js"], ["rotapress.mjs", "rotapress.mjs"]])
    if (!existsSync(join(appPath, target)))
      copyFileSync(join(release, "app", "scripts", "release", "bootstrap", source), join(appPath, target));
}

async function activate() {
  const staged = resolve(values.staged ?? "");
  const manifest = releaseManifest(staged);
  const release = join(appPath, "releases", manifest.name);
  const previous = readCurrent(appPath);
  const staging = stagingFolder(staged);
  const discardStaging = () => staging && rmSync(staging, { recursive: true, force: true });
  if (previous === manifest.name) {
    discardStaging();
    return { activated: manifest.name, commit: manifest.commit, unchanged: true, applied: [] };
  }
  const files = dataFiles(dataDirectory());
  if (!existsSync(files.runtime) || !existsSync(files.migrator))
    throw new Error("Install RotaPress through /install before automatic updates or deployments.");
  const migratorUrl = readSettings(files.migrator).MIGRATION_DATABASE_URL;
  // Email settings an older installer left in rotapress.env must be importable before anything changes.
  checkEmailSettings(files);
  const earlier = readState();
  const retry = earlier?.release === manifest.name && earlier.previous === previous && earlier.backup && existsSync(earlier.backup);
  const backup = retry ? earlier.backup
    : (await createBackup({ files, migratorUrl, release: manifest, reason: values.reason === "update" ? "update" : "deploy" })).folder;
  const state = { previous, release: manifest.name, commit: manifest.commit, backup, applied: [], switched: false };
  saveState(state);
  state.applied = await applyMariaDbMigrations(migratorUrl);
  saveState(state);
  // The new website reads its email account only from the database. rotapress.env
  // keeps the old values until the new release's update task removes them, so the
  // running update task (the previous release) can still email the owners about this update.
  await importEmailSettings({ files, migratorUrl, keepSettings: true });
  // Move the staged release into place only now: this process runs from it, and the
  // database driver loads modules lazily. Only Node built-ins are used after this.
  // A leftover folder of this name (an earlier failed run) is not live; replace it.
  mkdirSync(join(appPath, "releases"), { recursive: true });
  rmSync(release, { recursive: true, force: true });
  renameSync(staged, release);
  discardStaging();
  placeBootstrap(release);
  pointTo(appPath, manifest.name);
  requestRestart(appPath);
  state.switched = true;
  saveState(state);
  // Keep the active and the previous release, which a rollback returns to.
  const keep = new Set([manifest.name, previous].filter(Boolean));
  for (const name of readdirSync(join(appPath, "releases")))
    if (!keep.has(name) && existsSync(join(appPath, "releases", name, "RELEASE.json")))
      rmSync(join(appPath, "releases", name), { recursive: true, force: true });
  return { activated: manifest.name, commit: manifest.commit, previous, applied: state.applied, backup };
}

function rollback() {
  const state = readState();
  if (!state) throw new Error("There is no deployment to return from.");
  if (state.applied.length)
    throw new Error(`Database migrations ran (${state.applied.join(", ")}); restore ${state.backup} with the previous release instead.`);
  if (!state.previous) throw new Error("There is no previous release to return to.");
  pointTo(appPath, state.previous);
  requestRestart(appPath);
  return { restored: state.previous };
}

try {
  if (!values["app-path"] || dirname(appPath) === appPath) throw new Error("Pass --app-path.");
  const result = positionals[0] === "activate" ? await activate() : positionals[0] === "rollback" ? rollback() : null;
  if (!result) throw new Error("Use activate or rollback.");
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  // Our refusals are actionable; driver and system errors print only their code.
  const own = error instanceof Error && !("code" in error) && !("errno" in error);
  process.stderr.write(`${own ? error.message : `Deployment stopped (${String(error?.code ?? "UNKNOWN")}).`}\n`);
  process.exitCode = 1;
}
