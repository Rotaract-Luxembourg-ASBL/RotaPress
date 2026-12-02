import { randomBytes } from "node:crypto";
import { existsSync, linkSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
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
 * website's Check for updates takes it for a few seconds to write its answer. The
 * lock holds a token: only its holder renews or removes it. A lock whose process
 * ended, or that has not been renewed for two hours, is first moved aside under a
 * unique name and checked unchanged, so two processes never both take it over; a
 * lock taken meanwhile and moved by mistake is put back.
 * @returns {{ beat: () => void, release: () => void } | null} null while another run holds it
 */
export function acquireUpdateLock(files, now = () => Date.now()) {
  const lock = files.updateLock;
  const token = randomBytes(12).toString("hex");
  const startedAt = new Date(now()).toISOString();
  const body = () => JSON.stringify({ pid: process.pid, token, startedAt, heartbeatAt: new Date(now()).toISOString() });
  const ours = () => readJson(lock)?.token === token;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      writeFileSync(lock, body(), { flag: "wx", mode: 0o600 });
      return {
        beat: () => {
          if (ours()) writeFileSync(lock, body(), { mode: 0o600 });
        },
        release: () => {
          try {
            if (ours()) unlinkSync(lock);
          } catch {
            // Already gone.
          }
        },
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    let text;
    try {
      text = readFileSync(lock, "utf8");
    } catch {
      continue; // Released meanwhile.
    }
    let holder = null;
    try {
      holder = JSON.parse(text);
    } catch {
      // An unreadable lock counts as stale.
    }
    const heartbeat = Date.parse(holder?.heartbeatAt ?? "");
    if (Number.isInteger(holder?.pid) && alive(holder.pid) && now() - heartbeat < staleAfterMs) return null;
    const aside = `${lock}.${randomBytes(6).toString("hex")}.stale`;
    try {
      renameSync(lock, aside);
    } catch {
      continue; // Moved or released meanwhile.
    }
    let moved = null;
    try {
      moved = readFileSync(aside, "utf8");
    } catch {
      // Treated as changed below.
    }
    if (moved !== text) {
      try {
        linkSync(aside, lock);
      } catch {
        // A newer lock exists already; its holder keeps it.
      }
      rmSync(aside, { force: true });
      return null;
    }
    rmSync(aside, { force: true });
  }
  return null;
}
