import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { restoreBackup } from "./backup.mjs";
import { importEmailSettings } from "./email_import.mjs";
import { ChecksFailed, installationChecks } from "./install_steps.mjs";
import { BackupRefused, noSpace, readBackupArchive } from "./restore_archive.mjs";
import { discardUpload, markUnpacked, readUpload, restorePaths, spareBytes } from "./restore_upload.mjs";
import { cronCommand, writePrivate } from "./settings.mjs";
import { freeBytes } from "./update_steps.mjs";

/*
 * The installer's restore of an uploaded backup. The job first unpacks the upload
 * with every check of restore_archive.mjs ("backup", before anything is created),
 * then, once the database accounts exist (created by the installer or entered by
 * the owner), runs the same host and database checks as a new installation
 * ("check") and the Terminal restore (backup.mjs restoreBackup, "load" and
 * "files") with its refusal of a database that holds data.
 */

/** The database a restore wrote into, without its account or password. */
const databaseOf = (migratorUrl) => {
  const url = new URL(migratorUrl);
  return `${url.hostname}:${url.port || "3306"}${url.pathname}`;
};

/**
 * Lets Try again continue a restore that stopped after loading the backup's rows:
 * only this backup, into this same database, as recorded by this installer.
 */
export function loadedRecord(files, migratorUrl) {
  const path = restorePaths(files).loaded;
  const database = databaseOf(migratorUrl);
  return {
    loaded: (manifest) => {
      if (!existsSync(path)) return false;
      try {
        const saved = JSON.parse(readFileSync(path, "utf8"));
        return saved?.database === database && saved.backup === manifest.database.sha256;
      } catch {
        return false;
      }
    },
    save: (manifest) => writePrivate(path, `${JSON.stringify({ database, backup: manifest.database.sha256, loadedAt: new Date().toISOString() })}\n`),
  };
}

/** Unpacks the uploaded backup once, checking it entirely; a retry reuses the result. */
export async function unpackUpload(files, free = freeBytes) {
  const paths = restorePaths(files);
  const upload = readUpload(files);
  if (!upload?.complete || !upload.summary) throw new BackupRefused("Upload the backup file again, then try again.");
  if (upload.unpacked && existsSync(join(paths.unpacked, "manifest.json"))) return { folder: paths.unpacked, summary: upload.summary };
  rmSync(paths.unpacked, { recursive: true, force: true });
  // Room for what the archive holds and for copying its files into the uploads folder.
  const available = free(files.directory);
  const budget = available === null ? Number.POSITIVE_INFINITY : available - spareBytes - upload.summary.uploadBytes;
  if (budget <= 0) throw new BackupRefused(noSpace);
  try {
    const { summary } = await readBackupArchive(paths.archive, { target: paths.unpacked, budget });
    markUnpacked(files);
    return { folder: paths.unpacked, summary };
  } catch (error) {
    rmSync(paths.unpacked, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Restores the uploaded backup with the new accounts. Returns failed host or
 * database checks instead of continuing, like completeInstallation.
 * @param {{ appUrl: string }} site
 * @param {{ migratorUrl: string, runtimeUrl: string }} access
 * @param {{ checks?: typeof installationChecks }} [deps] the host and database checks (replaced in tests)
 */
export async function completeRestore(files, site, access, step = (_id, work) => work(), { checks = installationChecks } = {}) {
  // Already unpacked by the job's first step; reused without reading the archive again.
  const backup = await unpackUpload(files);
  let health;
  try {
    health = await step("check", async () => {
      const found = await checks(access);
      if (found.failures.length) throw new ChecksFailed(found.failures);
      return found.health;
    });
  } catch (error) {
    if (error instanceof ChecksFailed) return { failed: error.failures };
    throw error;
  }
  const restored = await restoreBackup({
    files,
    folder: backup.folder,
    migratorUrl: access.migratorUrl,
    runtimeUrl: access.runtimeUrl,
    appUrl: site.appUrl,
    resume: loadedRecord(files, access.migratorUrl),
    // A backup from before email accounts moved into the database brings its email settings back, as in Terminal.
    step: (id, work) => step(id, id !== "files" ? work : async () => {
      const result = await work();
      await importEmailSettings({ files, migratorUrl: access.migratorUrl });
      return result;
    }),
  });
  discardUpload(files);
  return {
    failed: [],
    result: { ...restored, summary: backup.summary, health: [...health, "Tables match this release"], cron: cronCommand(files) },
  };
}
