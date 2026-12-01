import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pipeline, Readable } from "node:stream";
import { parseEnv } from "node:util";
import { createGzip } from "node:zlib";

/*
 * Backups as Settings → Backups lists and downloads them; also used by the backup
 * task and the release rehearsal. Only reads: backup.mjs writes a backup folder
 * with its manifest last, so a folder without a valid manifest is unfinished.
 *
 * A download is a .tar.gz of one backup folder in the format that
 * `rotapress.mjs restore` accepts once extracted, with digests and row counts
 * recomputed for what it holds. It leaves out what a restore does not need and
 * what would let the file's holder use members' accounts: sign-in sessions, sign-in
 * codes and links (verification), connection tokens and Google's tokens for
 * linked accounts (everyone signs in again after a restore). It also leaves out
 * the installer account (migrator.env) and the database address, password and data
 * folder, which the restore replaces. It keeps what a restored website cannot work
 * without: the sign-in secret (it encrypts connected clients' secrets), the
 * encryption key of stored service credentials (including the email accounts,
 * which travel encrypted in the database copy and send sign-in codes) and the
 * scheduled-jobs key (cron.curl). Backups taken before email accounts moved into
 * the database also keep the email settings of their rotapress.env. Node built-ins only: the website bundles
 * this module. Its paths are marked `turbopackIgnore`: they lie in the private
 * data folder at runtime, and joins such as `<folder>/settings/<file>` would
 * otherwise trace every matching project file (tests included) into the server.
 */

export const backupFormat = "rotapress-mariadb-backup";
// Finished backups kept by the backup task, which deletes only automatic ones
// (taken before updates and deployments) to stay within it.
export const backupLimit = 10;
export const automaticReasons = new Set(["update", "deploy"]);
// rotapress-<UTC second>, with -02 … -99 for later backups started in the same second.
export const backupNamePattern = /^rotapress-\d{8}T\d{6}Z(?:-\d{2})?$/u;
export const uploadNamePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[a-z0-9]{2,8}$/u;
const downloadSettings = ["rotapress.env", "cron.curl"];
const withheldSettings = new Set(["DATABASE_URL", "ROTAPRESS_DATA_DIR"]);
export const withheldTables = new Set(["session", "verification", "oauth_access_token", "oauth_refresh_token"]);
// Google's tokens for linked accounts (RotaPress does not use them; sign-in renews them).
export const blankedColumns = {
  account: ["access_token", "refresh_token", "id_token", "access_token_expires_at", "refresh_token_expires_at"],
};
const maxManifestBytes = 64 * 1024 ** 2;
const maxEntryBytes = 8 * 1024 ** 3 - 1; // The ustar size field holds 11 octal digits.

/** Thrown when a backup cannot be listed or downloaded; `message` is a plain sentence. */
export class BackupUnavailable extends Error {}

/** The entry's size when it is a regular file (never a link), else null. */
function regularFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && !stat.isSymbolicLink() ? stat.size : null;
  } catch {
    return null;
  }
}

function realFolder(path) {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

const count = (value) => Number.isSafeInteger(value) && value >= 0;

/** The manifest of a finished backup folder, checked for shape; throws BackupUnavailable. */
function readManifest(folder) {
  const path = join(/* turbopackIgnore: true */ folder, "manifest.json");
  const size = regularFile(path);
  if (size === null || size > maxManifestBytes) throw new BackupUnavailable("This backup is unfinished or damaged.");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new BackupUnavailable("This backup's manifest cannot be read.");
  }
  const tables = manifest?.database?.tables;
  if (manifest?.format !== backupFormat || manifest.version !== 1 || !Number.isFinite(Date.parse(manifest.createdAt)) ||
      !tables || typeof tables !== "object" || Array.isArray(tables) ||
      !Object.values(tables).every((table) => count(table?.rows) && Array.isArray(table.columns)) ||
      !Array.isArray(manifest.uploads) ||
      !manifest.uploads.every((upload) => uploadNamePattern.test(upload?.name ?? "") && count(upload.size)))
    throw new BackupUnavailable("This folder is not a RotaPress backup.");
  return manifest;
}

/**
 * A finished backup in `backups/<name>`, or null.
 * @returns {{ name: string, createdAt: string, reason: string, version: string | null, tables: number,
 *   rows: number, uploads: number, databaseBytes: number, bytes: number } | null}
 */
export function backupSummary(backups, name) {
  if (!backupNamePattern.test(name)) return null;
  const folder = join(/* turbopackIgnore: true */ backups, name);
  if (!realFolder(folder)) return null;
  let manifest;
  try {
    manifest = readManifest(folder);
  } catch {
    return null;
  }
  const databaseBytes = regularFile(join(/* turbopackIgnore: true */ folder, "database.jsonl"));
  if (databaseBytes === null) return null;
  const tables = Object.values(manifest.database.tables);
  const uploadBytes = manifest.uploads.reduce((total, upload) => total + upload.size, 0);
  const version = manifest.release?.version;
  return {
    name,
    createdAt: new Date(manifest.createdAt).toISOString(),
    reason: /^[a-z]{1,20}$/u.test(manifest.reason ?? "") ? manifest.reason : "operator",
    version: typeof version === "string" && /^[0-9A-Za-z.+ -]{1,40}$/u.test(version) ? version : null,
    tables: tables.length,
    rows: tables.reduce((total, table) => total + table.rows, 0),
    uploads: manifest.uploads.length,
    databaseBytes,
    bytes: databaseBytes + uploadBytes,
  };
}

/**
 * Every finished backup, newest first. Unfinished folders, links and other entries are skipped.
 * @returns {NonNullable<ReturnType<typeof backupSummary>>[]}
 */
export function listBackups(backups) {
  if (!realFolder(backups)) return [];
  const summaries = [];
  for (const name of readdirSync(backups).filter((entry) => backupNamePattern.test(entry)).sort().reverse()) {
    const summary = backupSummary(backups, name);
    if (summary) summaries.push(summary);
  }
  return summaries;
}

function header(name, size, type, mtime) {
  if (Buffer.byteLength(name) > 100) throw new BackupUnavailable("A backup entry's name is too long for the archive.");
  if (size > maxEntryBytes) throw new BackupUnavailable("A file in this backup is too large for the archive.");
  const block = Buffer.alloc(512);
  const octal = (value, length) => `${value.toString(8).padStart(length - 1, "0")}\0`;
  block.write(name, 0, 100, "utf8");
  block.write(octal(type === "5" ? 0o700 : 0o600, 8), 100);
  block.write(octal(0, 8), 108);
  block.write(octal(0, 8), 116);
  block.write(octal(size, 12), 124);
  block.write(octal(mtime, 12), 136);
  block.write("        ", 148);
  block.write(type, 156);
  block.write("ustar\u000000", 257);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}


/** The website's settings without what a restore replaces (database account and data folder). */
function restoreSettings(path) {
  const values = parseEnv(readFileSync(path, "utf8"));
  const lines = Object.entries(values).filter(([key]) => !withheldSettings.has(key)).map(([key, value]) => {
    if (!/^[A-Z][A-Z0-9_]*$/u.test(key) || /["\\\r\n\0]/u.test(value) || value.includes("${"))
      throw new BackupUnavailable("This backup's settings cannot be prepared for download.");
    return `${key}="${value}"`;
  });
  return Buffer.from(`${lines.join("\n")}\n`);
}

/**
 * The database lines of a download: rows of withheld tables are left out and the
 * blanked columns are emptied; every other line is passed on unchanged.
 */
async function* downloadLines(path, manifest) {
  const blank = new Map(Object.entries(blankedColumns).map(([table, names]) => [table,
    names.map((column) => manifest.database.tables[table]?.columns.indexOf(column) ?? -1).filter((index) => index >= 0)]));
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    // backup.mjs writes each row as {"t":"<table>","r":[…]}.
    const table = /^\{"t":"([A-Za-z0-9_]+)","r":/u.exec(line)?.[1];
    if (!table) throw new BackupUnavailable("This backup's database file cannot be read.");
    if (withheldTables.has(table)) continue;
    if (!blank.get(table)?.length) {
      yield { table, text: `${line}\n` };
      continue;
    }
    const row = JSON.parse(line);
    for (const index of blank.get(table)) row.r[index] = null;
    yield { table, text: `${JSON.stringify({ t: table, r: row.r })}\n` };
  }
}

/** Reads the database once to give the download's size, digests and row counts. */
async function downloadDatabase(path, manifest) {
  const whole = createHash("sha256");
  const tables = Object.fromEntries(Object.entries(manifest.database.tables)
    .map(([table, entry]) => [table, { ...entry, rows: 0, hash: createHash("sha256") }]));
  let size = 0;
  for await (const { table, text } of downloadLines(path, manifest)) {
    if (!tables[table]) throw new BackupUnavailable("This backup's database file does not match its manifest.");
    whole.update(text);
    tables[table].hash.update(text);
    tables[table].rows += 1;
    size += Buffer.byteLength(text);
  }
  const database = {
    sha256: whole.digest("hex"),
    tables: Object.fromEntries(Object.entries(tables)
      .map(([table, { hash, ...entry }]) => [table, { ...entry, sha256: hash.digest("hex") }])),
  };
  return { size, database };
}

/**
 * The entries of a download, checked before anything is sent.
 * @returns {Promise<{ root: string, mtime: number, entries: { name: string, type: "0" | "5", size: number,
 *   content?: Buffer, path?: string, source?: () => AsyncIterable<Buffer> }[] }>}
 */
export async function archiveEntries(backups, name) {
  const folder = join(/* turbopackIgnore: true */ backups, name);
  if (!backupNamePattern.test(name) || !realFolder(folder)) throw new BackupUnavailable("This backup no longer exists.");
  const manifest = readManifest(folder);
  const missing = () => new BackupUnavailable("A file in this backup is missing or does not match its manifest.");
  if (!realFolder(join(/* turbopackIgnore: true */ folder, "settings")) || (manifest.uploads.length && !realFolder(join(/* turbopackIgnore: true */ folder, "uploads"))))
    throw missing();
  const root = name.replace(/^rotapress-/u, "rotapress-backup-");
  const mtime = Math.floor(Date.parse(manifest.createdAt) / 1000);
  const databasePath = join(/* turbopackIgnore: true */ folder, "database.jsonl");
  if (regularFile(databasePath) === null) throw missing();
  const { size: databaseSize, database } = await downloadDatabase(databasePath, manifest);
  const settings = downloadSettings.filter((file) => regularFile(join(/* turbopackIgnore: true */ folder, "settings", file)) !== null);
  const manifestText = Buffer.from(`${JSON.stringify({ ...manifest, database, settings,
    download: { withheldTables: [...withheldTables], blankedColumns } }, null, 2)}\n`);
  const entries = [{ name: `${root}/`, type: "5", size: 0 },
    { name: `${root}/manifest.json`, type: "0", size: manifestText.length, content: manifestText },
    { name: `${root}/database.jsonl`, type: "0", size: databaseSize, source: async function* () {
      for await (const { text } of downloadLines(databasePath, manifest)) yield Buffer.from(text);
    } }];
  const file = (entry, path, expected) => {
    const size = regularFile(path);
    if (size === null || (expected !== undefined && size !== expected)) throw missing();
    entries.push({ name: `${root}/${entry}`, type: "0", size, path });
  };
  entries.push({ name: `${root}/uploads/`, type: "5", size: 0 });
  for (const upload of manifest.uploads) file(`uploads/${upload.name}`, join(/* turbopackIgnore: true */ folder, "uploads", upload.name), upload.size);
  entries.push({ name: `${root}/settings/`, type: "5", size: 0 });
  for (const setting of settings) {
    const path = join(/* turbopackIgnore: true */ folder, "settings", setting);
    if (setting === "rotapress.env") {
      const content = restoreSettings(path);
      entries.push({ name: `${root}/settings/${setting}`, type: "0", size: content.length, content });
    } else file(`settings/${setting}`, path);
  }
  return { root, mtime, entries };
}

async function* tarChunks({ mtime, entries }) {
  for (const entry of entries) {
    yield header(entry.name, entry.size, entry.type, mtime);
    if (entry.type === "5") continue;
    if (entry.content) yield entry.content;
    else {
      let sent = 0;
      for await (const chunk of entry.source ? entry.source() : createReadStream(entry.path)) {
        sent += chunk.length;
        if (sent > entry.size) break;
        yield chunk;
      }
      // A changed file would corrupt the archive: stop the download instead.
      if (sent !== entry.size) throw new BackupUnavailable("A file in this backup changed while it was being downloaded.");
    }
    if (entry.size % 512) yield Buffer.alloc(512 - (entry.size % 512));
  }
  yield Buffer.alloc(1024);
}

/**
 * A download of `backups/<name>`: checks the folder and reads its database once,
 * then streams the gzip-compressed tar archive. A failure while streaming ends the
 * stream with an error, so the browser reports an incomplete download.
 * @returns {Promise<{ filename: string, stream: import("node:stream").Readable }>}
 */
export async function backupArchive(backups, name) {
  const archive = await archiveEntries(backups, name);
  const gzip = createGzip();
  pipeline(Readable.from(tarChunks(archive)), gzip, () => undefined);
  return { filename: `${archive.root}.tar.gz`, stream: gzip };
}
