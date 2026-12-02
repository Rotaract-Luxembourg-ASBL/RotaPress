import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { writePrivate } from "./private_file.mjs";

/*
 * Files in the private data folder that connect the website with the updater.
 * The website (restricted account, no installer credentials) writes only the
 * owner's choices: update-settings.json (automatic updates on or off) and
 * update-request.json ("Update now" or "Check now"). The updater, run by the
 * scheduled task, writes update-status.json, which the administration shows.
 * None of them holds a password, key or setup link.
 */

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

export function readStatus(files) {
  const status = readJson(files.updateStatus);
  return status?.format === 1 ? status : { format: 1 };
}

/** Merges a change into update-status.json (atomic, mode 0600). */
export function writeStatus(files, change) {
  const next = { ...readStatus(files), ...change, format: 1 };
  writePrivate(files.updateStatus, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** Automatic updates are on unless the owner switched them off. */
export function readUpdateSettings(files) {
  return { automatic: readJson(files.updateSettings)?.automatic !== false };
}

/**
 * Takes the owner's pending request, if any: "update" installs an available
 * update now, "check" only looks for one. A request older than a day is dropped.
 */
export function takeRequest(files, now = Date.now()) {
  if (!existsSync(files.updateRequest)) return null;
  const request = readJson(files.updateRequest);
  try {
    unlinkSync(files.updateRequest);
  } catch {
    return null; // Another run took it.
  }
  const requestedAt = Date.parse(request?.requestedAt ?? "");
  if (!["update", "check"].includes(request?.action) || !/^[0-9a-f-]{36}$/u.test(request?.id ?? "") ||
      !(now - requestedAt < 24 * 60 * 60_000))
    return null;
  return { id: request.id, action: request.action, requestedAt: request.requestedAt };
}

const staleAfterMs = 2 * 60 * 60_000;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

/**
 * One updater at a time. The scheduled task starts every minute while an update
 * or a backup may take longer; a later run leaves a live lock alone and ends. The
 * website's Check for updates takes it for a few seconds to write its answer. A lock whose
 * process ended, or that has not been renewed for two hours, is replaced.
 * @returns {{ beat: () => void, release: () => void } | null} null while another run holds it
 */
export function acquireUpdateLock(files, now = () => Date.now()) {
  const body = (startedAt) => JSON.stringify({ pid: process.pid, startedAt, heartbeatAt: new Date(now()).toISOString() });
  const startedAt = new Date(now()).toISOString();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(files.updateLock, body(startedAt), { flag: "wx", mode: 0o600 });
      return {
        beat: () => writeFileSync(files.updateLock, body(startedAt), { mode: 0o600 }),
        release: () => {
          try {
            if (readJson(files.updateLock)?.pid === process.pid) unlinkSync(files.updateLock);
          } catch {
            // Already gone.
          }
        },
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const holder = readJson(files.updateLock);
      const heartbeat = Date.parse(holder?.heartbeatAt ?? "");
      const stale = !Number.isInteger(holder?.pid) || !alive(holder.pid) || !(now() - heartbeat < staleAfterMs);
      if (!stale) return null;
      try {
        unlinkSync(files.updateLock);
      } catch {
        return null;
      }
    }
  }
  return null;
}
