import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import mysql from "mysql2/promise";
import { configureMariaDbSession, mariaDbConnectionOptions } from "../../db/mariadb/connection.mjs";
import { createBackup } from "./backup.mjs";
import { automaticReasons as automatic, backupLimit, backupNamePattern, listBackups } from "./backup_archive.mjs";
import { readSettings, writePrivate } from "./settings.mjs";
import { acquireUpdateLock, readStatus as readUpdateStatus } from "./update_state.mjs";
import { freeBytes } from "./update_steps.mjs";

/*
 * Backups that an owner asks for in Settings → Backups. The website writes only
 * backup-request.json; the scheduled task (`rotapress.mjs update --scheduled`)
 * takes it after its update work, under the same lock, so a backup never runs
 * during an update. Only this process reads the installer account. It checks the
 * free disk space, makes the backup with createBackup (database and uploads with
 * the keys, the format `restore` accepts) and records progress and the result in
 * backup-status.json, which holds no paths, keys or addresses.
 *
 * At most `backupLimit` finished backups are kept. RotaPress deletes only the
 * oldest backups taken automatically before updates or deployments, and never
 * the newest of those or the one a stopped database update keeps for its retry
 * (update-status.json). Backups made from Settings or in Terminal are never
 * deleted. When the backups it keeps reach the limit, a new backup is refused
 * with what to do instead.
 */

export { backupLimit };
const requestMaxAgeMs = 24 * 60 * 60_000;
const marginBytes = 100 * 1024 ** 2;
const megabytes = (bytes) => Math.max(1, Math.ceil(bytes / 1024 ** 2));

/** A refusal or stop that the owner can act on; `message` is shown as written. */
export class BackupRefused extends Error {}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

export function readBackupStatus(files) {
  const status = readJson(files.backupStatus);
  return status?.format === 1 ? status : { format: 1 };
}

/** Merges a change into backup-status.json (atomic, mode 0600). */
export function writeBackupStatus(files, change) {
  const next = { ...readBackupStatus(files), ...change, format: 1 };
  writePrivate(files.backupStatus, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/**
 * Takes the owner's pending request. Only a regular file in the data folder
 * counts: a link in its place is removed without being followed. A request older
 * than a day, or of another shape, is dropped.
 */
export function takeBackupRequest(files, now = Date.now()) {
  let stat;
  try {
    stat = lstatSync(files.backupRequest);
  } catch {
    return null;
  }
  const request = stat.isFile() && !stat.isSymbolicLink() && stat.size <= 4096 ? readJson(files.backupRequest) : null;
  try {
    unlinkSync(files.backupRequest);
  } catch {
    return null; // Another run took it.
  }
  const requestedAt = Date.parse(request?.requestedAt ?? "");
  if (request?.action !== "backup" || !/^[0-9a-f-]{36}$/u.test(request?.id ?? "") || !(now - requestedAt < requestMaxAgeMs))
    return null;
  return { id: request.id, requestedAt: new Date(requestedAt).toISOString() };
}

/** Bytes of the files in the uploads folder (links and folders are not uploads). */
function uploadBytes(directory) {
  if (!existsSync(directory)) return 0;
  let total = 0;
  for (const name of readdirSync(directory)) {
    const stat = lstatSync(join(directory, name));
    if (stat.isFile()) total += stat.size;
  }
  return total;
}

/** The size of the club's tables as MariaDB reports it, read with the installer account. */
async function databaseBytes(migratorUrl) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(migratorUrl));
  try {
    await configureMariaDbSession(connection);
    const [[row]] = await connection.query(
      "SELECT COALESCE(SUM(DATA_LENGTH), 0) AS bytes FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
    return Number(row.bytes) || 0;
  } finally {
    await connection.end().catch(() => undefined);
  }
}

/**
 * The scheduled task's backup step: idle without a request, busy while an update
 * holds the lock (the request waits for the next run).
 * @param {{ files: ReturnType<import("./settings.mjs").dataFiles>, release?: object, deps?: object }} options
 */
export async function runBackupRequest({ files, release = {}, deps = {} }) {
  const o = { now: () => new Date(), freeBytes, databaseBytes, createBackup, ...deps };
  const requested = existsSync(files.backupRequest) || isLink(files.backupRequest);
  if (!requested && !readBackupStatus(files).running) return { outcome: "idle" };
  const lock = acquireUpdateLock(files, () => o.now().getTime());
  if (!lock) return { outcome: "busy", message: "An update is running; the backup waits for the next run." };
  const timer = setInterval(() => {
    try {
      lock.beat();
    } catch {
      // The next beat retries.
    }
  }, 30_000);
  timer.unref();
  try {
    // Progress is only written under the lock, so progress left without one is
    // from a run that was ended (by the host's limits, for example).
    const left = readBackupStatus(files).running;
    if (left) {
      const removed = removeUnfinished(files, left.folder);
      writeBackupStatus(files, { running: null, lastResult: { at: o.now().toISOString(), outcome: "failed", backup: null,
        message: `The last backup was interrupted before it finished${removed ? "; its unfinished files were removed" : ""}. ` +
          "Choose Back up now to try again." } });
    }
    const request = takeBackupRequest(files, o.now().getTime());
    if (!request) return { outcome: "idle" };
    return await backUp({ o, lock, files, release, request });
  } finally {
    clearInterval(timer);
    lock.release();
  }
}

function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

async function backUp({ o, lock, files, release, request }) {
  const at = () => o.now().toISOString();
  const startedAt = at();
  // The folder being written (its name only), so an ended run's files can be removed.
  let folder;
  const step = (name, path) => {
    lock.beat();
    if (path) folder = basename(path);
    writeBackupStatus(files, { running: { step: name, startedAt, requestedAt: request.requestedAt, ...(folder ? { folder } : {}) } });
  };
  try {
    step("check");
    if (!existsSync(files.runtime) || !existsSync(files.migrator))
      throw new BackupRefused("RotaPress is not installed in this data folder yet.");
    const migratorUrl = readSettings(files.migrator).MIGRATION_DATABASE_URL;
    const existing = listBackups(files.backups);
    const kept = existing.length - prunable(files, existing).length;
    if (kept >= backupLimit)
      throw new BackupRefused(`RotaPress keeps at most ${backupLimit} backups, and ${kept} are ones it never deletes itself: backups made from Settings or in Terminal, ` +
        "the newest backup taken before an update and any backup a stopped update still needs. Download the backups you want to keep, " +
        "then delete older folders in File Manager under rotapress-data/backups.");
    const database = Math.max(existing[0]?.databaseBytes ?? 0, await o.databaseBytes(migratorUrl));
    const needed = uploadBytes(files.uploads) + 2 * database + marginBytes;
    const free = o.freeBytes(files.directory);
    if (free !== null && free < needed)
      throw new BackupRefused(`There is not enough free disk space for a backup: about ${megabytes(needed)} MB is needed and ${megabytes(free)} MB is free. ` +
        "Download old backups and delete them in File Manager under rotapress-data/backups, or ask your hosting for more space." +
        unfinishedAdvice(files));
    const made = await o.createBackup({ files, migratorUrl, release, reason: "owner", progress: step });
    const removed = pruneAutomatic(files);
    const name = String(made.folder).split(/[\\/]/u).at(-1);
    const message = `Backed up the database (${made.tables} tables) and ${made.uploads} uploaded file${made.uploads === 1 ? "" : "s"}.` +
      (removed ? ` To keep at most ${backupLimit} backups, RotaPress deleted ${removed} older backup${removed === 1 ? "" : "s"} taken before updates.` : "");
    writeBackupStatus(files, { running: null, lastResult: { at: at(), outcome: "created", backup: name, message } });
    return { outcome: "created", message };
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]{2,30}$/u.test(error?.code ?? "") ? ` (${error.code})` : "";
    // Our own sentences (plain errors from backup.mjs) are shown; driver and system errors only by code.
    const own = error instanceof BackupRefused ||
      (error?.constructor === Error && !("code" in error) && !("errno" in error) && error.message.length <= 300);
    const message = own ? error.message : `The backup stopped unexpectedly${code}. Nothing was kept; choose Back up now to try again.`;
    writeBackupStatus(files, { running: null, lastResult: { at: at(), outcome: "failed", backup: null, message } });
    return { outcome: "failed", message };
  }
}

/**
 * The finished backups retention may delete, newest first: automatic ones except
 * the newest and the one update-status.json keeps for a stopped database update.
 */
function prunable(files, backups) {
  const needed = String(readUpdateStatus(files).databaseBackup?.folder ?? "").split(/[\\/]/u).at(-1);
  const automaticBackups = backups.filter((backup) => automatic.has(backup.reason));
  return automaticBackups.slice(1).filter((backup) => backup.name !== needed);
}

const realFolder = (path) => {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
};

/** Backup folders without a manifest: ended runs, or a backup still being written in Terminal. */
function unfinished(files) {
  if (!realFolder(files.backups)) return [];
  return readdirSync(files.backups).filter((name) =>
    backupNamePattern.test(name) && realFolder(join(files.backups, name)) && !existsSync(join(files.backups, name, "manifest.json")));
}

function unfinishedAdvice(files) {
  const names = unfinished(files);
  if (!names.length) return "";
  return ` ${names.length === 1 ? `The folder ${names[0]} is an unfinished backup` : `${names.length} folders (${names.slice(0, 3).join(", ")}) are unfinished backups`}` +
    " without a manifest.json; unless a backup is running in Terminal, delete them first.";
}

/** Removes the folder an ended run was writing, when it never got its manifest. */
function removeUnfinished(files, name) {
  if (typeof name !== "string" || !unfinished(files).includes(name)) return false;
  rmSync(join(files.backups, name), { recursive: true, force: true });
  return true;
}

/** Deletes the oldest prunable automatic backups beyond the limit; returns how many. */
export function pruneAutomatic(files, limit = backupLimit) {
  const backups = listBackups(files.backups);
  const oldestFirst = prunable(files, backups).reverse();
  let removed = 0;
  for (const backup of oldestFirst) {
    if (backups.length - removed <= limit) break;
    rmSync(join(files.backups, backup.name), { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}
