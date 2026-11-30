import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { applyMariaDbMigrations } from "../mariadb/migrations.mjs";
import { createBackup, restoreBackup } from "./backup.mjs";
import { runBackupRequest } from "./backup_task.mjs";
import { hasEmailSettings, importEmailSettings } from "./email_import.mjs";
import { schemaState } from "./gate.mjs";
import { recoverOwner } from "./owner_recovery.mjs";
import { runOwnerRecoveryRequest } from "./owner_recovery_task.mjs";
import { writeStatus } from "./update_state.mjs";
import { cronCommand, dataDirectory, dataFiles, readSettings, releaseRoot, updateCommand } from "./settings.mjs";
import { runUpdater } from "./updater.mjs";

/*
 * Operator commands of a prebuilt release, run from the release folder in the
 * hosting panel's terminal or over SSH. Commands that change the database use the
 * installer account from the private migrator settings, never the website.
 */

const usage = `Usage: node scripts/release/cli.mjs <command>
  status                 Release, data folder and database state (no secrets)
  backup                 Save the database, uploads and keys to the data folder's backups
  upgrade [--no-backup]  Back up, then apply this release's database update; restart afterwards
  restore <backup>       Restore into an empty database (ROTAPRESS_RESTORE_MIGRATOR_URL,
                         ROTAPRESS_RESTORE_RUNTIME_URL, optional ROTAPRESS_RESTORE_SITE_URL)
  update                 Install the latest signed release now (backup, migrations, switch, check)
  update --scheduled     The scheduled task's run: an owner recovery confirmed on /recovery,
                         then finish database updates, check and install automatic updates and
                         make a backup requested in Settings, quietly
                         (--data <folder> names the data folder)
  cron                   Print the scheduled task commands
  recover-owner <email>  Revoke the owner's sessions and issue a 15-minute recovery claim`;

const release = () => {
  const path = join(releaseRoot, "RELEASE.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { version: "source checkout" };
};

function installed(files) {
  if (!existsSync(files.runtime) || !existsSync(files.migrator))
    throw new Error("RotaPress is not installed in this data folder. Open /install first.");
  return {
    runtime: readSettings(files.runtime),
    migratorUrl: readSettings(files.migrator).MIGRATION_DATABASE_URL,
  };
}

/**
 * The scheduled task moves email settings that are still in rotapress.env (an
 * update's activation, a restored older backup) into the database once the
 * database is current, then removes them from the file. Never fails the run;
 * the outcome is kept in update-status.json without values.
 */
async function moveEmailSettings(files) {
  if (!existsSync(files.runtime) || !existsSync(files.migrator) || !hasEmailSettings(readSettings(files.runtime))) return;
  if ((await schemaState(readSettings(files.runtime).DATABASE_URL)) !== "current") return;
  let result;
  try {
    result = await importEmailSettings({ files, migratorUrl: readSettings(files.migrator).MIGRATION_DATABASE_URL });
  } catch (error) {
    const own = error instanceof Error && !("code" in error) && !("errno" in error);
    result = { outcome: "failed", message: own ? error.message : `The email settings could not be moved (${String(error?.code ?? "UNKNOWN")}).` };
  }
  writeStatus(files, { emailSettings: { at: new Date().toISOString(), ...result } });
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "no-backup": { type: "boolean", default: false },
      scheduled: { type: "boolean", default: false },
      data: { type: "string" },
    },
  });
  const [command, argument] = positionals;
  // Cron does not see the application's settings, so the update task names the folder.
  if (values.data) process.env.ROTAPRESS_DATA_DIR = values.data;
  const files = dataFiles(dataDirectory());
  const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  if (command === "status") {
    const settings = existsSync(files.runtime) ? readSettings(files.runtime) : null;
    return print({
      release: release(),
      dataFolder: files.directory,
      installed: Boolean(settings),
      database: settings ? await schemaState(settings.DATABASE_URL) : "not installed",
      backups: existsSync(files.backups) ? readdirSync(files.backups).filter((name) => name.startsWith("rotapress-")).length : 0,
    });
  }
  if (command === "cron")
    return process.stdout.write(`${cronCommand(files)}\n${updateCommand(files) ?? "Automatic updates: see the automatic updates guide."}\n`);
  if (command === "update") {
    let result;
    // An owner waiting on /recovery goes first: it is quick and needs no update lock.
    if (values.scheduled) await runOwnerRecoveryRequest({ files });
    try {
      result = await runUpdater({ files, releaseRoot, request: values.scheduled ? undefined : { action: "update" } });
      if (values.scheduled) await moveEmailSettings(files);
    } finally {
      // Then a backup asked for in Settings → Backups, under the same lock.
      if (values.scheduled) await runBackupRequest({ files, release: release() });
    }
    // The scheduled task stays quiet: owners receive results by email and in Settings.
    return values.scheduled ? undefined : print(result);
  }
  if (command === "backup") {
    const { migratorUrl } = installed(files);
    return print(await createBackup({ files, migratorUrl, release: release() }));
  }
  if (command === "upgrade") {
    const { migratorUrl } = installed(files);
    const backup = values["no-backup"] ? null : await createBackup({ files, migratorUrl, release: release() });
    const applied = await applyMariaDbMigrations(migratorUrl);
    await importEmailSettings({ files, migratorUrl });
    return print({
      backup: backup?.folder ?? "skipped",
      applied,
      next: "Restart the Node.js application in the hosting panel.",
    });
  }
  if (command === "restore" && argument) {
    const migratorUrl = process.env.ROTAPRESS_RESTORE_MIGRATOR_URL;
    const runtimeUrl = process.env.ROTAPRESS_RESTORE_RUNTIME_URL;
    if (!migratorUrl || !runtimeUrl)
      throw new Error("Set ROTAPRESS_RESTORE_MIGRATOR_URL and ROTAPRESS_RESTORE_RUNTIME_URL for the new database accounts.");
    const result = await restoreBackup({
      files,
      folder: resolve(argument),
      migratorUrl,
      runtimeUrl,
      appUrl: process.env.ROTAPRESS_RESTORE_SITE_URL,
    });
    // A backup from before email accounts moved into the database brings its email settings back.
    await importEmailSettings({ files, migratorUrl });
    return print({ ...result, next: "Restart the Node.js application, then add the cron command if it is missing." });
  }
  if (command === "recover-owner" && argument) {
    const { runtime, migratorUrl } = installed(files);
    const result = await recoverOwner({ files, migratorUrl, appUrl: runtime.APP_URL, email: argument });
    return print({ ...result, next: "Sign in again, open the recovery address and paste the claim from the private file within 15 minutes." });
  }
  throw new Error(usage);
}

main().catch((error) => {
  // Our refusals are actionable; driver and system errors print only their code.
  const own = error instanceof Error && !("code" in error) && !("errno" in error);
  process.stderr.write(`${own ? error.message : `The command stopped (${String(error?.code ?? "UNKNOWN")}).`}\n`);
  process.exitCode = 1;
});
