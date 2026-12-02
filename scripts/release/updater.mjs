import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyMariaDbMigrations } from "../mariadb/migrations.mjs";
import { createBackup } from "./backup.mjs";
import { layoutOf, pointTo, readCurrent, releaseManifest, requestRestart } from "./layout.mjs";
import { readSettings } from "./settings.mjs";
import { checkFailed, checkFeed, localRefusal } from "./update_check.mjs";
import { downloadVerified, fetchText, FeedUnavailable, updateFeed } from "./update_feed.mjs";
import { readTrustedKeys, UpdateRefused } from "./update_manifest.mjs";
import { importEmailSettings, moveEmailSettings } from "./email_import.mjs";
import { notifyOwners } from "./update_notify.mjs";
import { acquireUpdateLock, readUpdateSettings, takeRequest, writeStatus } from "./update_state.mjs";
import * as steps from "./update_steps.mjs";

/*
 * Automatic updates for a shared-hosting installation, run by the scheduled task
 * (`rotapress.mjs update --scheduled`) outside the website process: only this
 * command reads the installer account. Each run:
 *   1. finishes the running release's database update (a manual upload, or an
 *      update interrupted after it changed the database);
 *   2. every hour, or when the owner asked, reads the signed manifest of the
 *      latest release and refuses other engines, older versions and changed history
 *      (update_check.mjs, shared with the website's Check for updates);
 *   3. when automatic updates are on or the owner chose Update now: checks the
 *      website and disk space, downloads and verifies the archive, unpacks it and
 *      runs the new release's activation (backup, migrations, switch, restart),
 *      waits for the new release to answer, and returns to the previous release
 *      when it does not and no migration ran;
 *   4. records the result for the administration and emails the owners.
 */

const checkEveryMs = 60 * 60_000;
const retryFailedAfterMs = 24 * 60 * 60_000;
const retryStoppedAfterMs = 15 * 60_000;

class NotStarted extends Error {}

const loopback = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

/** Real host steps; tests replace any of them through `deps`. */
function dependencies(deps = {}) {
  const env = deps.env ?? process.env;
  const feedOverride = env.ROTAPRESS_UPDATE_FEED || undefined;
  return {
    now: () => new Date(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    fetchFn: fetch,
    // Every feed, including a rehearsal one, is verified with the keys shipped in this release.
    keys: readTrustedKeys(fileURLToPath(new URL("./update-keys.json", import.meta.url))),
    feedOverride,
    healthOrigin: loopback(env.ROTAPRESS_UPDATE_HEALTH_ORIGIN ?? ""),
    // How long a restarted release may take to answer; shorter only in loopback rehearsals.
    healthTimeoutMs: loopback(env.ROTAPRESS_UPDATE_HEALTH_ORIGIN ?? "") && Number(env.ROTAPRESS_UPDATE_HEALTH_SECONDS) > 0
      ? Number(env.ROTAPRESS_UPDATE_HEALTH_SECONDS) * 1000 : 180_000,
    nodeVersion: process.version,
    appliedTags: steps.appliedTags,
    ownerEmails: steps.ownerEmails,
    senderInUse: steps.emailSenderInUse,
    activate: steps.activateRelease,
    extract: steps.extractArchive,
    freeBytes: steps.freeBytes,
    waitForWebsite: steps.waitForWebsite,
    endProcess: steps.endWebsiteProcess,
    staleProcesses: steps.staleWebsiteProcesses,
    finishDatabase: async ({ files, migratorUrl, release, backup }) => {
      if (!backup) {
        try {
          backup = (await createBackup({ files, migratorUrl, release, reason: "update" })).folder;
        } catch (error) {
          // A migration interrupted outside the updater: its own backup came before it.
          if (!/Finish the database update/u.test(error?.message ?? "")) throw error;
          backup = undefined;
        }
      }
      const applied = await applyMariaDbMigrations(migratorUrl);
      // A release uploaded by hand moves the email settings into the database here.
      await importEmailSettings({ files, migratorUrl });
      return { backup, applied };
    },
    send: undefined,
    moveEmailSettings,
    ...deps,
  };
}

/**
 * Compares the ledger with a release's migrations.
 * @returns {"current" | "behind" | "ahead" | "unavailable"}
 */
function databasePosition(rows, release) {
  if (!rows) return "unavailable";
  const known = rows.every((row, index) => release.migrations[index] === row.tag);
  if (!known || rows.length > release.migrations.length) return "ahead";
  return rows.length === release.migrations.length && rows.every((row) => row.state === "applied") ? "current" : "behind";
}

const summaries = {
  updated: ({ from, to }) => `Updated from ${from} to ${to}. The website was checked after the update and works.`,
  "database-updated": ({ to }) => `Finished the database update for ${to}. The website works.`,
  "rolled-back": ({ from, to, message }) =>
    `${to} did not start, so RotaPress went back to ${from}. ${message} ${to} is not installed again automatically.`,
  stopped: ({ to, message }) =>
    `The update to ${to} changed the database but did not finish. ${message} RotaPress tries again every 15 minutes.`,
  unhealthy: ({ to }) => `${to} is installed, but the website did not answer afterwards. RotaPress keeps checking.`,
  recovered: ({ to }) => `The website answers again on ${to}.`,
};

/**
 * One scheduled run, or an operator's `update` (request `{ action: "update" }`).
 * @param {{ files: ReturnType<import("./settings.mjs").dataFiles>, releaseRoot: string,
 *   request?: { action: "update" | "check" }, deps?: object }} options
 */
export async function runUpdater({ files, releaseRoot, request, deps }) {
  const o = dependencies(deps);
  const lock = acquireUpdateLock(files, () => o.now().getTime());
  if (!lock) return { outcome: "busy", message: "Another update run is in progress." };
  const timer = setInterval(() => {
    try {
      lock.beat();
    } catch {
      // The next beat retries.
    }
  }, 30_000);
  timer.unref();
  try {
    const result = await check({ o, lock, files, releaseRoot, forced: request });
    // Email settings still in rotapress.env move into the database only under this
    // lock: an update run by the previous release may still be waiting for its
    // health check and needs the file to email the owners about it.
    await o.moveEmailSettings(files);
    return result;
  } finally {
    clearInterval(timer);
    lock.release();
  }
}

async function check({ o, lock, files, releaseRoot, forced }) {
  const at = () => o.now().toISOString();
  const current = releaseManifest(releaseRoot);
  const layout = layoutOf(releaseRoot);
  const feed = updateFeed(current, o.feedOverride);
  let status = writeStatus(files, {
    taskSeenAt: at(),
    current: { name: current.name, version: current.version },
    layout: layout.stable ? "stable" : "single",
    signing: o.keys.size > 0,
    feed: feed?.source ?? null,
    // The website judges a release's Node.js range with the task's version, not its own.
    node: o.nodeVersion,
  });
  if (!existsSync(files.runtime) || !existsSync(files.migrator))
    return { outcome: "not-installed", message: "RotaPress is not installed in this data folder yet." };
  const runtime = readSettings(files.runtime);
  const request = forced ?? takeRequest(files, o.now().getTime());
  const c = { o, lock, files, current, layout, feed, runtime, at, origin: o.healthOrigin ?? runtime.APP_URL,
    migratorUrl: readSettings(files.migrator).MIGRATION_DATABASE_URL };
  if (request) status = writeStatus(files, { lastRequest: { action: request.action, takenAt: at() } });
  c.status = status;
  // Most runs, once a minute, end here after reading only local files.
  if (quiet(c, request)) return { outcome: "idle", message: "Nothing to do until the next check." };

  const position = databasePosition(await o.appliedTags(runtime.DATABASE_URL).catch(() => null), current);
  if (status.database?.release !== current.name || status.database?.position !== position)
    c.status = status = writeStatus(files, { database: { release: current.name, position } });
  if (position === "behind") return finishDatabase(c);
  // A website process still runs another release (a manual upload, a move to the
  // application folder, a rollback): LiteSpeed ignores tmp/restart.txt, so end it.
  // The web server then starts the selected release on the next request.
  const stale = layout.stable ? o.staleProcesses(layout.root, current.name) : [];
  if (stale.filter((pid) => o.endProcess(pid)).length) writeStatus(files, { restartedAt: at() });
  if (status.watch?.release === current.name) {
    if (!(await o.waitForWebsite({ files, origin: c.origin, timeoutMs: 0, fetchFn: o.fetchFn, sleep: o.sleep })))
      return { outcome: "waiting", message: "The website has not answered since the update." };
    await finish(c, "recovered", { from: null, to: current.version });
  }
  // Decided here without asking the feed, so it never postpones the first real
  // check once the cause is fixed (a trusted key, the application folder).
  const refusal = localRefusal({ stable: layout.stable, feed, keys: o.keys });
  if (refusal) return checked(c, "refused", refusal, true);

  const now = o.now().getTime();
  // The database is ahead of this release: an update stopped after its migrations.
  const recovering = position === "ahead" && !(now < Date.parse(status.retryAt ?? ""));
  if (position === "ahead" && !recovering)
    return { outcome: "waiting", message: "Waiting to try the stopped update again." };
  // The website's Check for updates found a version while automatic updates are
  // on: look again now and install it, rather than at the next hourly check. The
  // updater's own check replaces that record, so this happens once per find.
  const websiteFound = status.lastCheck?.source === "website" && status.lastCheck.outcome === "available" &&
    readUpdateSettings(files).automatic;
  const lastFeedCheck = status.lastCheck?.local || websiteFound ? Number.NaN : Date.parse(status.lastCheck?.at ?? "");
  if (!request && !recovering && now - lastFeedCheck < checkEveryMs)
    return { outcome: "idle", message: "Nothing to do until the next check." };
  const found = await checkFeed({ current, feed, keys: o.keys, at, nodeVersion: o.nodeVersion, fetchFn: o.fetchFn });
  c.status = writeStatus(files, found.change);
  if (found.outcome === "failed" || found.outcome === "refused")
    return { outcome: found.outcome === "refused" ? "refused" : "check-failed", message: found.message };
  if (found.outcome === "current") return { outcome: "current", message: found.message };
  const { manifest, notesUrl } = found;
  const hold = c.status.hold;
  const held = hold?.version === manifest.version && (hold.until === null || now < Date.parse(hold.until));
  if (!(request?.action === "update" || recovering || (readUpdateSettings(files).automatic && !held)))
    return { outcome: "available", message: held ? `RotaPress ${manifest.version} failed earlier; choose Update now to try it again.` : found.message };
  return install(c, manifest, notesUrl, recovering);
}

/**
 * Whether this run can end without the database or a process scan: nothing was
 * asked, no update is running, stopped or being watched, an earlier run found this
 * release's database current, the website last started this release, and the last
 * check is under an hour old (or cannot happen here). A manual upload, a request or
 * the hourly check makes the run a full one.
 */
function quiet({ o, files, current, layout, feed, status }, request) {
  if (request || status.running || status.watch || status.retryAt) return false;
  if (status.database?.release !== current.name || status.database.position !== "current") return false;
  if (layout.stable && steps.runningWebsite(files)?.release !== current.name) return false;
  if (localRefusal({ stable: layout.stable, feed, keys: o.keys })) return status.lastCheck?.local === true;
  const check = status.lastCheck;
  if (!check || check.local) return false;
  if (check.source === "website" && check.outcome === "available" && readUpdateSettings(files).automatic) return false;
  return o.now().getTime() - Date.parse(check.at ?? "") < checkEveryMs;
}

function checked(c, outcome, message, local = false) {
  writeStatus(c.files, checkFailed(c.at(), outcome, message, local ? { local: true } : {}));
  return { outcome: outcome === "refused" ? "refused" : "check-failed", message };
}

/** The running release's own database update (a manual upload or an interrupted update). */
async function finishDatabase(c) {
  const { o, files, current, status } = c;
  if (status.lastResult?.kind === "stopped" && o.now().getTime() < Date.parse(status.retryAt ?? ""))
    return { outcome: "waiting", message: "Waiting to try the database update again." };
  const details = { from: null, to: current.version };
  writeStatus(files, { running: { version: current.version, step: "migrate", startedAt: c.at() } });
  try {
    // A retry keeps the backup taken before the first attempt.
    const earlier = status.databaseBackup?.release === current.name && existsSync(status.databaseBackup.folder ?? "")
      ? status.databaseBackup.folder : undefined;
    let backup = earlier;
    try {
      ({ backup } = await o.finishDatabase({ files, migratorUrl: c.migratorUrl, release: current, backup: earlier }));
    } catch (error) {
      const message = error instanceof Error && !("code" in error) ? error.message : "The database update stopped.";
      return finish(c, "stopped", { ...details, message, backup }, { retryAt: o.now().getTime() + retryStoppedAfterMs,
        databaseBackup: backup ? { release: current.name, folder: backup } : status.databaseBackup ?? null });
    }
    const since = c.at();
    const serving = steps.runningWebsite(files);
    requestRestart(c.layout.appRoot);
    const works = await o.waitForWebsite({ files, origin: c.origin, name: current.name, since, fetchFn: o.fetchFn, sleep: o.sleep,
      timeoutMs: o.healthTimeoutMs, replacePid: serving?.pid, endProcess: o.endProcess });
    return works
      ? finish(c, "database-updated", { ...details, backup }, { databaseBackup: null })
      : finish(c, "unhealthy", { ...details, backup }, { watch: { release: current.name }, databaseBackup: null });
  } finally {
    writeStatus(files, { running: null });
  }
}

const megabytes = (bytes) => Math.ceil(bytes / 1024 ** 2);

async function install(c, manifest, notesUrl, recovering) {
  const { o, files, current, feed, runtime } = c;
  const root = c.layout.root;
  const startedAt = c.at();
  const step = (name) => {
    c.lock.beat();
    writeStatus(files, { running: { version: manifest.version, step: name, startedAt } });
  };
  const incoming = join(root, "incoming");
  const archive = join(incoming, manifest.archive);
  const unpacked = join(incoming, `extract.${randomBytes(4).toString("hex")}`);
  const details = { from: current.version, to: manifest.version, notesUrl };
  let changing = false;
  try {
    step("check");
    if (!recovering && !(await o.waitForWebsite({ files, origin: c.origin, timeoutMs: 10_000, fetchFn: o.fetchFn, sleep: o.sleep })))
      return finish(c, "failed", { ...details, message: "The website was not answering before the update, so RotaPress changed nothing. It tries again later." }, { notify: false });
    const free = o.freeBytes(root);
    const needed = manifest.size + 2 * manifest.unpackedSize + 200 * 1024 ** 2;
    if (free !== null && free < needed)
      throw new NotStarted(`There is not enough free disk space: about ${megabytes(needed)} MB is needed and ${megabytes(free)} MB is free. Delete old backups or unused files in File Manager.`);
    step("download");
    mkdirSync(incoming, { recursive: true });
    rmSync(archive, { force: true });
    await downloadVerified(feed, feed.assetUrl(manifest.tag, manifest.archive), archive,
      { size: manifest.size, sha256: manifest.sha256, fetchFn: o.fetchFn });
    const published = await fetchText(feed, feed.assetUrl(manifest.tag, `${manifest.archive}.sha256`), { maxBytes: 1024, fetchFn: o.fetchFn });
    if (published.trim().split(/\s+/u)[0] !== manifest.sha256)
      throw new NotStarted("The published checksum does not match the signed one. Nothing was installed.");
    step("unpack");
    mkdirSync(unpacked);
    await o.extract(archive, unpacked).catch((error) => {
      throw new NotStarted(error.message);
    });
    rmSync(archive, { force: true });
    const staged = join(unpacked, "rotapress", "releases", manifest.name);
    let found;
    try {
      found = releaseManifest(staged);
    } catch {
      found = null;
    }
    if (found?.commit !== manifest.commit || found.version !== manifest.version)
      throw new NotStarted("The archive does not contain the signed release. Nothing was installed.");
    step("activate");
    changing = true;
    const serving = steps.runningWebsite(files);
    const before = await o.appliedTags(runtime.DATABASE_URL).catch(() => null);
    let activation;
    try {
      activation = await o.activate({ staged, root, files });
    } catch (error) {
      const after = await o.appliedTags(runtime.DATABASE_URL).catch(() => null);
      const changed = !before || !after || JSON.stringify(before) !== JSON.stringify(after);
      if (readCurrent(root) !== manifest.name) {
        if (!changed) {
          changing = false;
          throw new NotStarted(`The update stopped before changing anything. ${error.message}`);
        }
        return finish(c, "stopped", { ...details, message: error.message }, { retryAt: o.now().getTime() + retryStoppedAfterMs });
      }
      activation = { applied: changed ? ["unknown"] : [] }; // Switched, then stopped while tidying up.
    }
    step("restart");
    if (await o.waitForWebsite({ files, origin: c.origin, name: manifest.name, since: startedAt, fetchFn: o.fetchFn, sleep: o.sleep,
      timeoutMs: o.healthTimeoutMs, replacePid: serving?.pid, endProcess: o.endProcess })) {
      steps.pruneUpdateBackups(files);
      return finish(c, "updated", { ...details, backup: activation.backup });
    }
    if (!activation.applied.length) {
      const failed = steps.runningWebsite(files);
      pointTo(root, current.name);
      const since = c.at();
      requestRestart(root);
      const works = await o.waitForWebsite({ files, origin: c.origin, name: current.name, since, fetchFn: o.fetchFn, sleep: o.sleep,
        timeoutMs: o.healthTimeoutMs, replacePid: failed?.pid, endProcess: o.endProcess });
      return finish(c, "rolled-back", { ...details, message: works
        ? "The new version did not answer after it was started."
        : "The new version did not answer, and the previous version has not answered yet either." },
      { hold: { version: manifest.version, until: null }, watch: works ? null : { release: current.name } });
    }
    return finish(c, "unhealthy", { ...details, backup: activation.backup }, { watch: { release: manifest.name } });
  } catch (error) {
    const known = error instanceof NotStarted || error instanceof FeedUnavailable || error instanceof UpdateRefused;
    const code = /^[A-Z][A-Z0-9_]{2,30}$/u.test(error?.code ?? "") ? ` (${error.code})` : "";
    const message = known ? error.message
      : changing ? `The update stopped unexpectedly${code}.` : `The update stopped unexpectedly${code}. Nothing was changed.`;
    return finish(c, "failed", { ...details, message },
      { hold: { version: manifest.version, until: new Date(o.now().getTime() + retryFailedAfterMs).toISOString() } });
  } finally {
    rmSync(unpacked, { recursive: true, force: true });
    rmSync(archive, { force: true });
    writeStatus(files, { running: null });
  }
}

/** Records the result for the administration and emails the owners. */
async function finish(c, kind, details, { notify = true, hold, retryAt, watch, databaseBackup } = {}) {
  const message = summaries[kind]?.(details) ?? details.message;
  const status = c.status;
  let notified = "skipped";
  let note;
  let recipients = Array.isArray(status.recipients) ? status.recipients : [];
  if (notify)
    ({ notified, recipients, note } = await notifyOwners({ files: c.files, kind, details, cached: recipients,
      ownerEmails: c.o.ownerEmails, senderInUse: c.o.senderInUse, send: c.o.send }));
  const succeeded = ["updated", "database-updated", "recovered"].includes(kind);
  c.status = writeStatus(c.files, {
    lastResult: { at: c.at(), kind, from: details.from ?? null, to: details.to, message, notified, ...(note ? { notifyNote: note } : {}) },
    recipients,
    hold: succeeded ? null : hold ?? status.hold ?? null,
    retryAt: retryAt ? new Date(retryAt).toISOString() : null,
    watch: watch ?? null,
    ...(databaseBackup !== undefined ? { databaseBackup } : {}),
    // The version that check found is now installed: the check stands as up to date.
    ...(kind === "updated" ? { available: null, lastCheck: { at: status.lastCheck?.at ?? c.at(), outcome: "current",
      message: `RotaPress ${details.to} is installed; it is the newest version.` } } : {}),
  });
  return { outcome: kind, message };
}
