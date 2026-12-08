import { createHash } from "node:crypto";
import { createReadStream, mkdirSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createGunzip } from "node:zlib";
import { assertCompatibleBackup, BackupIncompatible } from "./backup.mjs";
import { backupFormat, uploadNamePattern, withheldTables } from "./backup_archive.mjs";
import { senderFromSettings } from "./email_accounts.mjs";
import { hasEmailSettings } from "./email_import.mjs";
import { envText, sha256 } from "./settings.mjs";

/*
 * Reads a backup download (the .tar.gz from Settings → Backups) that an owner
 * uploaded to the installer. The file is untrusted: it is accepted only in the
 * exact shape backup_archive.mjs writes. One folder named after the backup holds
 * manifest.json first, then database.jsonl, uploads/ and settings/; no links, no
 * other names, nothing outside that folder. Every size is bounded before anything
 * is written, each file is compared with the manifest's digest as it is written,
 * and the whole archive must end cleanly (gzip's own check included). Messages
 * are plain sentences that never quote the archive's contents.
 */

const KiB = 1024;
const MiB = 1024 * KiB;
const GiB = 1024 * MiB;
export const archiveLimits = Object.freeze({
  manifest: 64 * MiB,
  settings: 64 * KiB,
  // The largest file the website stores (a video).
  upload: 500 * MiB,
  uploads: 100_000,
  tables: 1_000,
  // Everything inside the archive once unpacked.
  unpacked: 32 * GiB,
  // Zero bytes after the end of the archive: tar pads to its 10 KiB record.
  padding: 10 * KiB,
});

/** A backup the installer will not use; `message` is a plain sentence. */
export class BackupRefused extends Error {}

const notBackup = "This file is not a RotaPress backup. Upload the file you downloaded from Settings → Backups.";
const damaged = "The backup file is damaged or incomplete. Download it again from Settings → Backups and upload it again.";
const unexpected = "This backup holds something a RotaPress backup never contains, so it was not used.";
const tooLarge = "This backup is larger than RotaPress can restore here.";
export const noSpace = "There is not enough free disk space to unpack this backup. Free up space in File Manager, then try again.";

const rootPattern = /^rotapress-backup-\d{8}T\d{6}Z(?:-\d{2})?$/u;
const hex = /^[0-9a-f]{64}$/u;
const identifier = /^[A-Za-z0-9_]{1,64}$/u;
const schemaTables = new Set(["rotapress_migration", "transaction_lock"]);
const settingsNames = ["rotapress.env", "cron.curl"];
const safeCount = (value, maximum) => Number.isSafeInteger(value) && value >= 0 && value <= maximum;
const refuse = (message) => {
  throw new BackupRefused(message);
};

/** The gzip stream of an archive as blocks of exact lengths, counting what it unpacks. */
function reader(path) {
  const source = createReadStream(path);
  const gunzip = createGunzip();
  source.on("error", (error) => gunzip.destroy(error));
  source.pipe(gunzip);
  const iterator = gunzip[Symbol.asyncIterator]();
  // Unread pieces, joined only when one block spans several: a large manifest is copied once.
  const pending = [];
  let buffered = 0;
  let total = 0;
  const more = async () => {
    const { value, done } = await iterator.next();
    if (done) return false;
    total += value.length;
    if (total > archiveLimits.unpacked) refuse(tooLarge);
    pending.push(value);
    buffered += value.length;
    return true;
  };
  /** Removes the first `length` buffered bytes (at most what is buffered). */
  const shift = (length) => {
    if (pending[0].length < length) pending.splice(0, pending.length, Buffer.concat(pending, buffered));
    const first = pending[0];
    if (first.length === length) pending.shift();
    else pending[0] = first.subarray(length);
    buffered -= length;
    return first.subarray(0, length);
  };
  return {
    async take(length) {
      while (buffered < length) if (!(await more())) refuse(damaged);
      return length ? shift(length) : Buffer.alloc(0);
    },
    async *chunks(length) {
      let left = length;
      while (left > 0) {
        if (!buffered && !(await more())) refuse(damaged);
        const piece = shift(Math.min(left, pending[0].length));
        left -= piece.length;
        yield piece;
      }
    },
    /** After the end of the archive only a little zero padding may follow, up to gzip's end. */
    async rest() {
      let padding = 0;
      for (;;) {
        for (const piece of pending) if (piece.some((byte) => byte !== 0)) refuse(unexpected);
        padding += buffered;
        pending.length = 0;
        buffered = 0;
        if (padding > archiveLimits.padding) refuse(unexpected);
        if (!(await more())) return;
      }
    },
    close() {
      source.destroy();
      gunzip.destroy();
    },
  };
}

const field = (block, start, length) => {
  const raw = block.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end < 0 ? length : end).toString("latin1");
};

/** One ustar header: a regular file or a folder, else refused. Null at the end. */
function header(block) {
  if (block.every((byte) => byte === 0)) return null;
  let sum = 0;
  for (let index = 0; index < 512; index += 1) sum += index >= 148 && index < 156 ? 32 : block[index];
  const stored = field(block, 148, 8).trim();
  const size = field(block, 124, 12).trim();
  if (!/^[0-7]{1,7}$/u.test(stored) || Number.parseInt(stored, 8) !== sum || !field(block, 257, 6).startsWith("ustar") ||
      !/^[0-7]{1,11}$/u.test(size))
    refuse(notBackup);
  const type = String.fromCharCode(block[156]);
  // Links, long names and every other entry kind are refused, as is a split name.
  if (!["0", "\0", "5"].includes(type) || field(block, 157, 100) || field(block, 345, 155)) refuse(unexpected);
  return { name: field(block, 0, 100), size: Number.parseInt(size, 8), folder: type === "5" };
}

/** Where an entry belongs inside the backup's folder, from a fixed list of names. */
function place(entry, root) {
  if (!entry.name.startsWith(`${root}/`)) refuse(unexpected);
  const rest = entry.name.slice(root.length + 1);
  let found = null;
  if (rest === "manifest.json") found = { kind: "manifest" };
  else if (rest === "database.jsonl") found = { kind: "database" };
  else if (rest === "uploads/" || rest === "settings/") found = { kind: "folder", name: rest.slice(0, -1) };
  else if (rest.startsWith("uploads/") && uploadNamePattern.test(rest.slice(8))) found = { kind: "upload", name: rest.slice(8) };
  else if (rest.startsWith("settings/") && settingsNames.includes(rest.slice(9))) found = { kind: "setting", name: rest.slice(9) };
  if (!found || entry.folder !== (found.kind === "folder")) refuse(unexpected);
  return found;
}

async function writeNew(path, content) {
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(content);
  } finally {
    await handle.close();
  }
}

/** The manifest of a download, checked for shape, limits and this release's history. */
export function checkManifest(text) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    refuse(notBackup);
  }
  const tables = manifest?.database?.tables;
  if (manifest?.format !== backupFormat || manifest.version !== 1 || !Number.isFinite(Date.parse(manifest.createdAt)) ||
      !hex.test(manifest.database?.sha256 ?? "") || !tables || typeof tables !== "object" || Array.isArray(tables))
    refuse(notBackup);
  // Downloads leave out sign-in sessions and tokens; folders copied by hand do not.
  if (!manifest.download || typeof manifest.download !== "object") refuse(notBackup);
  const names = Object.keys(tables);
  if (names.length > archiveLimits.tables || names.some((name) => !identifier.test(name) || schemaTables.has(name)) ||
      !Object.values(tables).every((table) => safeCount(table?.rows, Number.MAX_SAFE_INTEGER) && hex.test(table.sha256 ?? "") &&
        Array.isArray(table.columns) && table.columns.length > 0 && table.columns.length <= 1000 &&
        table.columns.every((column) => typeof column === "string" && identifier.test(column)) &&
        new Set(table.columns).size === table.columns.length))
    refuse(notBackup);
  const uploads = manifest.uploads;
  if (!Array.isArray(uploads) || uploads.length > archiveLimits.uploads ||
      !uploads.every((upload) => uploadNamePattern.test(upload?.name ?? "") && safeCount(upload.size, archiveLimits.upload) &&
        hex.test(upload.sha256 ?? "")) ||
      new Set(uploads.map((upload) => upload.name)).size !== uploads.length)
    refuse(notBackup);
  const settings = manifest.settings;
  if (!Array.isArray(settings) || settings.length !== settingsNames.length || !settingsNames.every((name) => settings.includes(name)))
    refuse(notBackup);
  // What every download leaves out (sign-in sessions, codes and tokens) must be absent.
  if ([...withheldTables].some((name) => Object.hasOwn(tables, name) && tables[name].rows !== 0)) refuse(unexpected);
  // A backup from before the owner set up the club holds nothing to restore.
  if (tables.organization?.rows !== 1)
    refuse("This backup was made before the club was set up, so it holds nothing to restore. Choose Start fresh instead.");
  // Refuses a backup from a newer or different release in its own words.
  try {
    assertCompatibleBackup(manifest);
  } catch (error) {
    if (error instanceof BackupIncompatible) refuse(error.message);
    throw error;
  }
  return manifest;
}

/**
 * The backup's settings must give the restored website its keys: `found` collects
 * them, and settingsMatch compares the cron key with the website's hash of it.
 */
function checkSettings(name, content, found) {
  const text = content.toString("utf8");
  if (name === "cron.curl") {
    found.cronKey = /Bearer ([A-Za-z0-9_-]{43})/u.exec(text)?.[1];
    if (!found.cronKey) refuse(damaged);
    return;
  }
  const values = parseEnv(text);
  if (!values.BETTER_AUTH_SECRET || !values.INTEGRATION_ENCRYPTION_KEY || (values.DATABASE_ENGINE ?? "mariadb") !== "mariadb" ||
      !hex.test(values.ROTAPRESS_CRON_KEY_SHA256 ?? ""))
    refuse(damaged);
  try {
    envText(values);
  } catch {
    refuse(damaged);
  }
  // Email settings from before they moved into the database are moved while restoring.
  if (hasEmailSettings(values) && senderFromSettings(values).problems.length)
    refuse("The email settings saved in this backup are incomplete, so it cannot be restored here.");
  found.cronHash = values.ROTAPRESS_CRON_KEY_SHA256;
}

const settingsMatch = (found) => typeof found.cronKey === "string" && found.cronHash === sha256(found.cronKey);

/** What the owner sees about a backup before restoring it. */
export function summarize(manifest) {
  const tables = Object.values(manifest.database.tables);
  const version = manifest.release?.version;
  return {
    createdAt: new Date(manifest.createdAt).toISOString(),
    version: typeof version === "string" && /^[0-9A-Za-z.+ -]{1,40}$/u.test(version) ? version : null,
    tables: tables.length,
    rows: tables.reduce((total, table) => total + table.rows, 0),
    uploads: manifest.uploads.length,
    uploadBytes: manifest.uploads.reduce((total, upload) => total + upload.size, 0),
  };
}

async function writeAll(handle, chunks, hash) {
  for await (const chunk of chunks) {
    hash.update(chunk);
    let offset = 0;
    while (offset < chunk.length) offset += (await handle.write(chunk, offset, chunk.length - offset)).bytesWritten;
  }
}

/**
 * Reads an uploaded backup archive. With `target`, unpacks it there (a new private
 * folder), refusing once more than `budget` bytes would be written; without it,
 * stops after the manifest. Returns the manifest and its summary.
 * @param {string} archive
 * @param {{ target?: string, budget?: number }} [options]
 */
export async function readBackupArchive(archive, { target, budget = Number.POSITIVE_INFINITY } = {}) {
  const input = reader(archive);
  try {
    const first = header(await input.take(512));
    if (!first?.folder || !first.name.endsWith("/") || !rootPattern.test(first.name.slice(0, -1)) || first.size) refuse(notBackup);
    const root = first.name.slice(0, -1);
    const second = header(await input.take(512));
    if (!second || place(second, root).kind !== "manifest" || second.size > archiveLimits.manifest) refuse(notBackup);
    const text = await input.take(second.size);
    await input.take((512 - (second.size % 512)) % 512);
    const manifest = checkManifest(text.toString("utf8"));
    if (!target) return { manifest, summary: summarize(manifest) };
    mkdirSync(target, { mode: 0o700 });
    const folder = (name) => mkdirSync(join(target, name), { recursive: true, mode: 0o700 });
    await writeNew(join(target, "manifest.json"), text);
    const expected = new Map(manifest.uploads.map((upload) => [upload.name, upload]));
    const seen = new Set();
    const found = {};
    let written = second.size;
    for (;;) {
      const entry = header(await input.take(512));
      if (!entry) break;
      const at = place(entry, root);
      const key = `${at.kind}:${at.name ?? ""}`;
      if (seen.has(key)) refuse(unexpected);
      seen.add(key);
      if (at.kind === "folder") {
        if (entry.size) refuse(unexpected);
        folder(at.name);
        continue;
      }
      const upload = at.kind === "upload" ? expected.get(at.name) : null;
      if ((at.kind === "upload" && (!upload || upload.size !== entry.size)) ||
          (at.kind === "setting" && entry.size > archiveLimits.settings))
        refuse(unexpected);
      written += entry.size;
      if (written > budget) refuse(noSpace);
      const path = at.kind === "database" ? join(target, "database.jsonl")
        : join(target, at.kind === "upload" ? "uploads" : "settings", at.name);
      if (at.kind !== "database") folder(at.kind === "upload" ? "uploads" : "settings");
      if (at.kind === "setting") {
        const content = await input.take(entry.size);
        checkSettings(at.name, content, found);
        await writeNew(path, content);
      } else {
        const hash = createHash("sha256");
        const handle = await open(path, "wx", 0o600);
        try {
          await writeAll(handle, input.chunks(entry.size), hash);
        } finally {
          await handle.close();
        }
        const digest = hash.digest("hex");
        if (digest !== (at.kind === "upload" ? upload.sha256 : manifest.database.sha256)) refuse(damaged);
      }
      await input.take((512 - (entry.size % 512)) % 512);
    }
    // The end of the archive is two zero blocks; gzip then checks the whole stream.
    if ((await input.take(512)).some((byte) => byte !== 0)) refuse(unexpected);
    await input.rest();
    if (!seen.has("database:") || !settingsNames.every((name) => seen.has(`setting:${name}`)) ||
        manifest.uploads.some((upload) => !seen.has(`upload:${upload.name}`)) || !settingsMatch(found))
      refuse(damaged);
    folder("uploads");
    folder("settings");
    return { manifest, summary: summarize(manifest) };
  } catch (error) {
    if (error instanceof BackupRefused) throw error;
    // gzip and file system errors carry codes; the owner gets a sentence.
    if (["ENOSPC", "EDQUOT"].includes(error?.code)) throw new BackupRefused(noSpace);
    if (/^Z_/u.test(String(error?.code ?? ""))) throw new BackupRefused(damaged);
    throw error;
  } finally {
    input.close();
  }
}
