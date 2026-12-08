import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { restoreBackup } from "./backup.mjs";
import { importEmailSettings } from "./email_import.mjs";
import { ChecksFailed, installationChecks } from "./install_steps.mjs";
import { BackupRefused, noSpace, readBackupArchive } from "./restore_archive.mjs";
import {
  clearStarted, discardUpload, markStarted, markUnpacked, readUpload, restorePaths, spareBytes,
} from "./restore_upload.mjs";
import { cronCommand, displayPath } from "./settings.mjs";
import { freeBytes } from "./update_steps.mjs";

/*
 * The installer's restore of an uploaded backup. The job first unpacks the upload
 * with every check of restore_archive.mjs ("backup", before anything is created),
 * then, once the database accounts exist (created by the installer or entered by
 * the owner), runs the same host and database checks as a new installation
 * ("check") and the Terminal restore (backup.mjs restoreBackup, "load" and
 * "files") with its refusal of a database that holds data. Try again continues
 * after a load that committed, because the database itself records it.
 */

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
 * database checks instead of continuing, like completeInstallation. Once
 * rotapress.env exists the website takes over: nothing after it fails the
 * restore, and what could not be tidied is returned in `warnings`.
 * @param {{ appUrl: string }} site
 * @param {{ migratorUrl: string, runtimeUrl: string }} access
 * @param {{ checks?: typeof installationChecks, importSettings?: typeof importEmailSettings }} [deps]
 *   the host and database checks and the email settings import (replaced in tests)
 */
export async function completeRestore(files, site, access, step = (_id, work) => work(),
  { checks = installationChecks, importSettings = importEmailSettings } = {}) {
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
    step,
    // Checked file by file as it was unpacked.
    verified: true,
    resume: { loading: () => markStarted(files), rolledBack: () => clearStarted(files) },
    // A backup from before email accounts moved into the database brings its email
    // settings; they move into the database before the settings take effect.
    settle: (path) => importSettings({ files: { runtime: path }, migratorUrl: access.migratorUrl }),
  });
  return { failed: [], result: { ...restored, summary: backup.summary, health: [...health, "Tables match this release"],
    cron: cronCommand(files), warnings: tidyRestore(files) } };
}

/**
 * Removes the restore folder, which holds a full copy of the backup, keys
 * included. Never throws: returns what the owner should remove by hand.
 */
export function tidyRestore(files) {
  try {
    discardUpload(files);
    return [];
  } catch {
    return [`Delete the folder ${displayPath(restorePaths(files).folder)} in File Manager. It holds a full copy of the backup, including its keys.`];
  }
}
