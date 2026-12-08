import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { singleLine } from "./email_accounts.mjs";
import { BackupRefused, readBackupArchive } from "./restore_archive.mjs";
import { ensurePrivateDirectory, writePrivate } from "./settings.mjs";
import { freeBytes } from "./update_steps.mjs";

/*
 * The backup file an owner uploads to the installer, sent in pieces of the
 * website's own upload size. Each piece is written where the file has reached,
 * so an upload that stopped continues there once the owner picks the same file
 * again. One upload at a time, kept in the private data folder's restore/ folder,
 * which is removed when the restore finishes or the owner starts again. When the
 * last piece arrives, the manifest is read at once, so a wrong file or a backup
 * from a newer release is refused before the database step. Once the restore
 * starts loading the backup's rows, the upload stays until the restore finishes:
 * another file must not follow rows that may already be in the database.
 */

// UPLOAD_CHUNK_BYTES of the website's media uploads (src/features/media/media_schemas.ts).
export const pieceBytes = 4 * 1024 * 1024;
export const maxArchiveBytes = 8 * 1024 ** 3;
export const spareBytes = 100 * 1024 ** 2;
const lockStaleMs = 10 * 60_000;

/** A refused upload request: an HTTP status and a plain sentence. */
export class UploadRefused extends Error {
  /** @param {number} status @param {string} message @param {Record<string, unknown>} [extra] */
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const restorePaths = (files) => {
  const folder = join(files.directory, "restore");
  return {
    folder,
    state: join(folder, "upload.json"),
    archive: join(folder, "backup.tar.gz"),
    lock: join(folder, "upload.lock"),
    unpacked: join(folder, "backup"),
    // Written before the backup's rows are loaded; removed only after a load that changed nothing.
    started: join(folder, "started.json"),
  };
};

const regularSize = (path) => {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && !stat.isSymbolicLink() ? stat.size : null;
  } catch {
    return null;
  }
};

/** Whether a restore began loading this upload's rows (see restore_steps.mjs). */
export const loadStarted = (files) => existsSync(restorePaths(files).started);
export const markStarted = (files) => writePrivate(restorePaths(files).started, `${JSON.stringify({ at: new Date().toISOString() })}
`);
export const clearStarted = (files) => rmSync(restorePaths(files).started, { force: true });
export const startedMessage = "This backup is already being restored, so another file cannot be used. Choose Continue to finish restoring it.";

/**
 * The upload as the owner should see it, or null. Once unpacked for a restore,
 * the archive itself is gone and the upload counts as complete.
 * @returns {{ name: string, size: number, received: number, complete: boolean, unpacked: boolean,
 *   summary: ReturnType<typeof import("./restore_archive.mjs").summarize> | null } | null}
 */
export function readUpload(files) {
  const paths = restorePaths(files);
  let state;
  try {
    state = JSON.parse(readFileSync(paths.state, "utf8"));
  } catch {
    return null;
  }
  if (typeof state?.name !== "string" || !Number.isSafeInteger(state.size)) return null;
  if (state.unpacked === true) return { ...state, received: state.size, complete: true, unpacked: true };
  const received = regularSize(paths.archive);
  if (received === null) return null;
  const complete = state.complete === true && received === state.size;
  return { ...state, received: Math.min(received, state.size), complete, unpacked: false, summary: complete ? state.summary : null };
}

const saveState = (files, state) => writePrivate(restorePaths(files).state, `${JSON.stringify(state)}\n`);

/** Removes the upload and anything unpacked from it. */
export const discardUpload = (files) => rmSync(restorePaths(files).folder, { recursive: true, force: true });

/** Records that the archive was unpacked for a restore and removes it to free the space. */
export function markUnpacked(files) {
  const current = readUpload(files);
  if (!current?.complete) return;
  saveState(files, { name: current.name, size: current.size, startedAt: current.startedAt, complete: true, unpacked: true, summary: current.summary });
  rmSync(restorePaths(files).archive, { force: true });
}

/**
 * Starts an upload of `name` (`size` bytes), or continues the one of the same file.
 * `busy` says whether an installation or restore is running, checked again here
 * because the request's body arrived after the installer's own check.
 * @param {{ free?: typeof freeBytes, busy?: () => boolean }} [options]
 * @returns {ReturnType<typeof readUpload>}
 */
export function beginUpload(files, { name, size }, options = {}) {
  const { free = freeBytes, busy = () => false } = options;
  // The file name is only shown back to the owner: one line of at most 255 characters.
  if (!singleLine(name, 255) || !Number.isSafeInteger(size) || size <= 0)
    throw new UploadRefused(400, "Choose the backup file to upload.");
  if (size > maxArchiveBytes) throw new UploadRefused(413, "This backup is larger than 8 GB, more than RotaPress can restore here.");
  if (busy()) throw new UploadRefused(409, "A restore or installation is running. Wait until it finishes.");
  const current = readUpload(files);
  if (current && current.name === name && current.size === size) return current;
  if (loadStarted(files)) throw new UploadRefused(409, startedMessage);
  discardUpload(files);
  const available = free(files.directory);
  if (available !== null && available < size + spareBytes)
    throw new UploadRefused(507, "There is not enough free disk space for this backup. Free up space in File Manager, then try again.");
  const paths = restorePaths(files);
  ensurePrivateDirectory(paths.folder);
  writeFileSync(paths.archive, "", { mode: 0o600, flag: "wx" });
  saveState(files, { name, size, startedAt: new Date().toISOString(), complete: false, summary: null });
  return readUpload(files);
}

function holdLock(path) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(path, `${process.pid} ${Date.now()}\n`, { mode: 0o600, flag: "wx" });
      return () => rmSync(path, { force: true });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const [pid, at] = readFileSync(path, "utf8").split(" ").map(Number);
      let alive = pid === process.pid;
      try {
        if (!alive) process.kill(pid, 0);
        alive = true;
      } catch (failure) {
        alive = failure?.code === "EPERM";
      }
      if (alive && Date.now() - at < lockStaleMs) return null;
      rmSync(path, { force: true });
    }
  }
  return null;
}

const startsLikeGzip = (path) => {
  const descriptor = openSync(path, "r");
  try {
    const head = Buffer.alloc(2);
    return readSync(descriptor, head, 0, 2, 0) === 2 && head[0] === 0x1f && head[1] === 0x8b;
  } finally {
    closeSync(descriptor);
  }
};

/**
 * Writes one piece at `offset` from `body`. Refuses a piece that is not where the
 * file has reached (with how far it got, so the browser continues there) or that
 * is larger than a piece. After the last piece the manifest is checked: a refused
 * file is removed and its reason returned as `error`.
 * @param {AsyncIterable<Buffer>} body
 */
export async function appendPiece(files, offset, body) {
  const paths = restorePaths(files);
  const current = readUpload(files);
  if (!current || current.complete) throw new UploadRefused(409, "Choose the backup file again to upload it.", { restart: true });
  const release = holdLock(paths.lock);
  if (!release) throw new UploadRefused(409, "The upload is busy.", { busy: true, received: current.received });
  try {
    const received = regularSize(paths.archive) ?? 0;
    if (!Number.isSafeInteger(offset) || offset !== received) return { ...current, received };
    const limit = Math.min(pieceBytes, current.size - offset);
    const handle = await open(paths.archive, "r+");
    let written = 0;
    try {
      for await (const chunk of body) {
        if (written + chunk.length > limit) {
          await handle.truncate(offset);
          throw new UploadRefused(413, "The upload sent more than expected. Choose the backup file again.", { restart: true });
        }
        let at = 0;
        while (at < chunk.length) at += (await handle.write(chunk, at, chunk.length - at, offset + written + at)).bytesWritten;
        written += chunk.length;
      }
    } finally {
      await handle.close();
    }
    if (offset === 0 && written && !startsLikeGzip(paths.archive)) {
      discardUpload(files);
      return { error: "This file is not a RotaPress backup. Upload the file you downloaded from Settings → Backups." };
    }
    if (statSync(paths.archive).size !== current.size) return readUpload(files);
    try {
      const { summary } = await readBackupArchive(paths.archive);
      saveState(files, { name: current.name, size: current.size, startedAt: current.startedAt, complete: true, summary });
      return readUpload(files);
    } catch (error) {
      if (!(error instanceof BackupRefused)) throw error;
      discardUpload(files);
      return { error: error.message };
    }
  } finally {
    release();
  }
}
