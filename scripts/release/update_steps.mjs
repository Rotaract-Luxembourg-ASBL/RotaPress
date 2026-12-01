import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync, statfsSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import mysql from "mysql2/promise";
import { configureMariaDbSession, mariaDbConnectionOptions } from "../../db/mariadb/connection.mjs";
import { backupNamePattern } from "./backup_archive.mjs";
import { mariaDbAccess, senderInUse } from "./email_accounts.mjs";

/*
 * The host-side steps of an automatic update, kept apart from the decisions in
 * updater.mjs so tests can replace them: unpacking a verified archive, running
 * the new release's own activation (backup, migrations, switch), reading the
 * migration ledger, waiting for the restarted website and pruning backups.
 */

const run = (command, args, options) => new Promise((done, fail) => {
  execFile(command, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
    if (error) {
      error.stdout = stdout;
      error.stderr = stderr;
      fail(error);
    } else done(stdout);
  });
});

/** A sentence from a child command's refusal, without paths or details beyond its first line. */
const firstLine = (text) => String(text ?? "").split(/\r?\n/u).find((line) => line.trim())?.trim().slice(0, 300) ?? "";

/**
 * Unpacks a verified release archive into an empty folder beside the live
 * releases. Every entry must lie inside the archive's `rotapress/` folder.
 */
export async function extractArchive(archive, destination) {
  const cwd = dirname(archive);
  const name = basename(archive);
  let listing;
  try {
    listing = await run("tar", ["-tzf", name], { cwd });
  } catch {
    throw new Error("The server's tar command could not read the update archive.");
  }
  for (const entry of listing.split(/\r?\n/u).filter(Boolean))
    if (!/^rotapress(\/|$)/u.test(entry) || entry.split("/").includes("..") || entry.includes("\\"))
      throw new Error("The update archive contains an unexpected path. Nothing was installed.");
  const target = relative(cwd, destination);
  await run("tar", ["-xzf", name, "-C", target, "--no-same-owner"], { cwd }).catch(() => {
    throw new Error("The update archive could not be unpacked. Check the free disk space.");
  });
}

/** Thrown when the new release's activation stops; `message` is its own sentence. */
export class ActivationFailed extends Error {}

/**
 * Runs `deploy.mjs activate` from the new release: it backs up, applies its own
 * migrations with the installer account and switches current.json.
 * @returns {Promise<{ activated: string, applied: string[], backup?: string, unchanged?: boolean }>}
 */
export async function activateRelease({ staged, root, files }) {
  try {
    const stdout = await run(process.execPath, [
      join(staged, "app", "scripts", "release", "deploy.mjs"),
      "activate", "--app-path", root, "--staged", staged, "--reason", "update",
    ], { env: { ...process.env, ROTAPRESS_DATA_DIR: files.directory }, timeout: 45 * 60_000 });
    return JSON.parse(stdout.trim().split(/\r?\n/u).at(-1));
  } catch (error) {
    throw new ActivationFailed(firstLine(error?.stderr) || "The new release could not be activated.");
  }
}

/**
 * The migration ledger, read with the website's restricted account.
 * @returns {Promise<{ tag: string, state: string }[]>}
 */
export async function appliedTags(runtimeUrl) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(runtimeUrl));
  try {
    await configureMariaDbSession(connection);
    const [rows] = await connection.query("SELECT tag, state FROM rotapress_migration ORDER BY position");
    return rows.map((row) => ({ tag: String(row.tag), state: String(row.state) }));
  } finally {
    await connection.end().catch(() => undefined);
  }
}

/** Approved owners with a verified email address, for update notifications. */
export async function ownerEmails(runtimeUrl) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(runtimeUrl));
  try {
    await configureMariaDbSession(connection);
    const [rows] = await connection.query(
      `SELECT DISTINCT u.email AS email FROM membership m JOIN \`user\` u ON u.id = m.user_id
       WHERE m.status = 'approved' AND m.role = 'owner' AND u.email_verified = TRUE ORDER BY u.email LIMIT 5`);
    return rows.map((row) => String(row.email));
  } finally {
    await connection.end().catch(() => undefined);
  }
}

/**
 * The club's email account in use, read with the website's restricted account and
 * decrypted with the installation's key, for update notices. Throws when the
 * database or the account cannot be read; null when no account is in use.
 */
export async function emailSenderInUse(runtimeUrl, key) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(runtimeUrl));
  try {
    await configureMariaDbSession(connection);
    return await senderInUse(mariaDbAccess(connection), key);
  } finally {
    await connection.end().catch(() => undefined);
  }
}

/** Free bytes for this account where `path` lives, or null when unknown. */
export function freeBytes(path) {
  try {
    const stats = statfsSync(path);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

async function healthy(origin, fetchFn) {
  try {
    const response = await fetchFn(`${origin}/api/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: { "user-agent": "RotaPress-updater", "cache-control": "no-cache" },
    });
    return response.status === 200 && (await response.json())?.status === "ok";
  } catch {
    return false;
  }
}

/**
 * Ends this account's previous website process, recorded by its own startup in
 * release-started.json. Passenger restarts on tmp/restart.txt, but LiteSpeed
 * (Krystal) keeps a detached process that ignores it; the web server then starts
 * the selected release on the next request. Only a running Node.js website
 * process of this account qualifies; anything else is left alone.
 */
export function endWebsiteProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  try {
    const command = readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll(String.fromCharCode(0), " ");
    if (!/next-server|lsnode|server\.js/u.test(command)) return false;
    process.kill(pid, "SIGTERM");
    return true;
  } catch {
    return false; // Already gone, another account's, or no /proc (not Linux).
  }
}

/**
 * Waits until the website answers /api/health and, when `name` is given, until
 * that release reported its start after `since` (release-started.json). The
 * health requests also make the web server start the new process. When
 * `replacePid` (the process running before the switch) still serves after
 * `graceMs`, it is ended once.
 */
export async function waitForWebsite({ files, origin, name, since, timeoutMs = 180_000, fetchFn = fetch, replacePid,
  graceMs = 20_000, endProcess = endWebsiteProcess,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)), now = () => Date.now() }) {
  const begun = now();
  const deadline = begun + timeoutMs;
  let ended = false;
  for (;;) {
    if (await healthy(origin, fetchFn)) {
      if (!name) return true;
      const started = readJson(files.releaseStarted);
      if (started?.release === name && Date.parse(started.startedAt) >= Date.parse(since)) return true;
    }
    if (now() >= deadline) return false;
    if (replacePid && !ended && now() - begun >= graceMs) {
      ended = true;
      endProcess(replacePid);
    }
    await sleep(5_000);
  }
}

/**
 * This account's RotaPress website processes that run something other than the
 * selected release: their working folder lies inside the application folder but
 * outside releases/<current>/ (Next.js works from its release's app/ folder).
 * Found through Linux /proc, which CageFS limits to the account's own processes;
 * elsewhere the list is empty.
 */
export function staleWebsiteProcesses(root, current, proc = "/proc") {
  const keep = join(root, "releases", current);
  let entries;
  try {
    entries = readdirSync(proc);
  } catch {
    return [];
  }
  const stale = [];
  for (const entry of entries) {
    if (!/^\d+$/u.test(entry) || Number(entry) === process.pid) continue;
    try {
      const cwd = readlinkSync(join(proc, entry, "cwd"));
      const command = readFileSync(join(proc, entry, "cmdline"), "utf8").replaceAll(String.fromCharCode(0), " ");
      if (cwd.startsWith(root + sep) && cwd !== keep && !cwd.startsWith(keep + sep) && /next-server|lsnode|server\.js/u.test(command))
        stale.push(Number(entry));
    } catch {
      // Another account's process, or it ended meanwhile.
    }
  }
  return stale;
}

/** The process that serves the website now, as its release recorded it. */
export function runningWebsite(files) {
  const started = readJson(files.releaseStarted);
  return Number.isInteger(started?.pid) && typeof started.release === "string" ? started : null;
}

/** Keeps the newest `keep` backups taken by updates; operator backups are never removed. */
export function pruneUpdateBackups(files, keep = 3) {
  if (!existsSync(files.backups)) return;
  const updates = readdirSync(files.backups)
    .filter((name) => backupNamePattern.test(name))
    .filter((name) => readJson(join(files.backups, name, "manifest.json"))?.reason === "update")
    .sort();
  for (const name of updates.slice(0, Math.max(0, updates.length - keep)))
    rmSync(join(files.backups, name), { recursive: true, force: true });
}
