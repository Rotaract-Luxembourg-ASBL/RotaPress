import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { parseEnv } from "node:util";
import type { Pool } from "mysql2";
import type { Connection } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as authSchema from "../../db/mariadb/schema/auth";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { createMariaDbDatabase } from "../../src/infrastructure/database/mariadb/client";
import { applyMariaDbMigrations, readMariaDbMigrations } from "../../scripts/mariadb/migrations.mjs";
import { createBackup, restoredAction } from "../../scripts/release/backup.mjs";
import { backupArchive, withheldTables } from "../../scripts/release/backup_archive.mjs";
import { importEmailSettings } from "../../scripts/release/email_import.mjs";
import { completeRestore } from "../../scripts/release/restore_steps.mjs";
import { appendPiece, beginUpload, loadStarted, readUpload, restorePaths } from "../../scripts/release/restore_upload.mjs";
import { cronConfig, dataFiles, envText, settingsPath } from "../../scripts/release/settings.mjs";
import { tarGzip } from "../support/backup-download";
import { readArchive } from "../support/backup-fixture";
import { emptyDatabase, mariaDbTargets, openSession, rows, type MariaDbTargets } from "./harness";

/*
 * M12 restoring a backup in the shared-hosting installer on real MariaDB 11.4: an
 * installed club is backed up, downloaded as from Settings → Backups and uploaded
 * in pieces; the installer's steps restore it into an empty database (the Terminal
 * restore underneath). The database itself records a committed load, so Try again
 * continues after a stop even without the installer's own record, and an emptied
 * database is loaded again instead of going live empty. A database that holds other
 * data is refused unchanged; email settings move into the database before the
 * website's settings exist; a backup from an older release is migrated forward.
 * Synthetic data only, in the dedicated rehearsal database.
 */

const appUrl = "https://club.rotapress-example.org";
const authSecret = randomBytes(32).toString("base64url");
const cronKey = randomBytes(32).toString("base64url");
const smtpPassword = randomBytes(18).toString("base64url");
let targets: MariaDbTargets;
let migrator: Connection;
let pool: Pool;
let work: string;
let archive: Buffer;
let before: Record<string, number>;
let ownerEmail: string;

async function counts() {
  const tables = await rows<{ name: string }>(migrator,
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
  const result: Record<string, number> = {};
  for (const { name } of tables) {
    if (name === "rotapress_migration") continue;
    const [row] = await rows<{ total: number }>(migrator, `SELECT COUNT(*) AS total FROM \`${name}\``);
    result[name] = Number(row!.total);
  }
  return result;
}

/** An installed club with an owner who has signed in and an open recovery link, as the website leaves it. */
async function installedClub() {
  const { db, pool: runtime } = createMariaDbDatabase(targets.rehearsalRuntime, 2);
  pool = runtime;
  const userId = randomUUID();
  ownerEmail = `owner-${userId}@example.test`;
  await db.insert(authSchema.user).values({ id: userId, name: "Owner", email: ownerEmail, emailVerified: true });
  const claim = randomBytes(32).toString("base64url");
  await migrator.query("INSERT INTO installation (id, nominated_email, claim_hash, claim_expires_at) VALUES (1, ?, ?, ?)",
    [ownerEmail, createHash("sha256").update(claim).digest("hex"), new Date(Date.now() + 60_000)]);
  await new InstallationService(new DatabaseInstallationStore(db)).complete(
    { userId, email: ownerEmail, emailVerified: true, sessionId: randomUUID(), authenticatedAt: new Date(), authMethod: "email-otp" },
    { name: "Fictional Restore Club", tagline: "Synthetic", description: "", locale: "en", timezone: "Europe/Luxembourg",
      accentColor: "#25636b", claim });
  await migrator.query(
    "INSERT INTO `session` (id, user_id, token, expires_at, auth_method) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR), 'email-otp')",
    [randomUUID(), userId, randomUUID()]);
  await migrator.query(
    "INSERT INTO owner_recovery (id, organization_id, user_id, nominated_email, claim_hash, expires_at) " +
    "SELECT ?, id, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE) FROM organization",
    [randomUUID(), userId, ownerEmail, randomBytes(32).toString("hex")]);
}

/** One upload request's body, as the installer reads it. */
async function* body(piece: Buffer) {
  yield piece;
}

/** A data folder as the installer leaves it once the owner's download is uploaded. */
async function uploaded(name: string, file = archive) {
  const files = dataFiles(join(work, name));
  mkdirSync(files.directory, { recursive: true });
  const half = Math.floor(file.length / 2);
  beginUpload(files, { name: "rotapress-backup.tar.gz", size: file.length });
  await appendPiece(files, 0, body(file.subarray(0, half)));
  const done = await appendPiece(files, half, body(file.subarray(half)));
  expect(done).toMatchObject({ complete: true, summary: { version: "0.9.0" } });
  return files;
}
const access = () => ({ migratorUrl: targets.rehearsalMigrator, runtimeUrl: targets.rehearsalRuntime });

/** The download with its manifest and database file changed (digests kept consistent, as a careful hand would). */
function rebuilt(change: (manifest: { migrations: unknown[]; database: { sha256: string } }, database: string) => string) {
  const entries = [...readArchive(archive)].map(([name, content]) => ({ name, body: content }));
  const manifestEntry = entries.find((entry) => entry.name.endsWith("/manifest.json"))!;
  const databaseEntry = entries.find((entry) => entry.name.endsWith("/database.jsonl"))!;
  const manifest = JSON.parse(String(manifestEntry.body));
  databaseEntry.body = Buffer.from(change(manifest, String(databaseEntry.body)));
  manifest.database.sha256 = createHash("sha256").update(databaseEntry.body).digest("hex");
  manifestEntry.body = Buffer.from(JSON.stringify(manifest));
  return tarGzip(entries);
}

beforeAll(async () => {
  targets = await mariaDbTargets();
  migrator = await openSession(targets.rehearsalMigrator);
  await emptyDatabase(migrator);
  await applyMariaDbMigrations(targets.rehearsalMigrator);
  await installedClub();
  work = mkdtempSync(join(tmpdir(), "rotapress-installer-restore-"));
  const source = dataFiles(join(work, "source"));
  mkdirSync(source.uploads, { recursive: true });
  writeFileSync(join(source.uploads, `${randomUUID()}.webp`), randomBytes(50_000));
  // An installation from before email accounts moved into the database keeps its sender in rotapress.env.
  writeFileSync(source.runtime, envText({ DATABASE_ENGINE: "mariadb", DATABASE_URL: targets.rehearsalRuntime, APP_URL: appUrl,
    BETTER_AUTH_SECRET: authSecret, INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"), ROTAPRESS_DATA_DIR: settingsPath(source.directory),
    ROTAPRESS_CRON_KEY_SHA256: createHash("sha256").update(cronKey).digest("hex"),
    EMAIL_PROVIDER: "smtp", EMAIL_FROM_NAME: "Fictional Restore Club", EMAIL_FROM_ADDRESS: "club@rotapress-example.org",
    SMTP_HOST: "smtp.rotapress-example.org", SMTP_PORT: "587", SMTP_USERNAME: "club", SMTP_PASSWORD: smtpPassword }));
  writeFileSync(source.migrator, envText({ MIGRATION_DATABASE_URL: targets.rehearsalMigrator }));
  writeFileSync(source.cron, cronConfig(appUrl, cronKey));
  const made = await createBackup({ files: source, migratorUrl: targets.rehearsalMigrator, release: { version: "0.9.0" }, reason: "owner" });
  archive = await buffer((await backupArchive(source.backups, made.folder.split(/[\\/]/u).at(-1)!)).stream);
  before = await counts();
}, 240_000);

afterAll(async () => {
  await migrator?.end();
  if (pool) await new Promise((done) => pool.end(done));
  if (work) rmSync(work, { recursive: true, force: true });
});

/*
 * The cPanel-shaped grant checks need accounts limited to one database (M07 and
 * release:check cover them); the local test accounts serve several databases.
 */
const checked: unknown[] = [];
const deps = { checks: async (settings: unknown) => {
  checked.push(settings);
  return { failures: [], health: ["MariaDB 11.4"] };
} };

/** The club as backed up, in the restored database and data folder. */
async function expectRestored(files: ReturnType<typeof dataFiles>) {
  // Sign-in sessions and codes are not in a download; the restore adds its audit entry and the email account from the settings.
  const after = await counts();
  const added = new Set(["audit_entry", "email_connection"]);
  for (const [table, total] of Object.entries(before))
    expect([table, after[table]]).toEqual([table, withheldTables.has(table) ? 0 : added.has(table) ? total + 1 : total]);
  const [marker] = await rows<{ total: number }>(migrator, "SELECT COUNT(*) AS total FROM audit_entry WHERE action = ?", [restoredAction]);
  expect(Number(marker!.total)).toBe(1);
  const [owner] = await rows<{ email: string }>(migrator, "SELECT email FROM `user` WHERE email = ?", [ownerEmail]);
  expect(owner?.email).toBe(ownerEmail);
  // Links emailed before the backup no longer work.
  const [open] = await rows<{ total: number }>(migrator,
    "SELECT COUNT(*) AS total FROM owner_recovery WHERE used_at IS NULL AND expires_at > UTC_TIMESTAMP(3)");
  expect(Number(open!.total)).toBe(0);
  // The club's keys come back with the new database account; the email settings are in the database, not the file.
  const text = readFileSync(files.runtime, "utf8");
  expect(parseEnv(text)).toMatchObject({ BETTER_AUTH_SECRET: authSecret, DATABASE_URL: targets.rehearsalRuntime, APP_URL: appUrl });
  expect(text).not.toContain("SMTP_");
  expect(text).not.toContain(smtpPassword);
  expect(readFileSync(files.cron, "utf8")).toContain(cronKey);
  expect(readFileSync(files.cronCommand, "utf8")).toContain("cron.curl");
  expect(readdirSync(files.uploads)).toHaveLength(1);
  expect(existsSync(restorePaths(files).folder) || existsSync(`${files.runtime}.restoring`)).toBe(false);
}

describe("M12 restoring a backup in the installer on real MariaDB 11.4", () => {
  it("refuses a database that holds other data and changes nothing", async () => {
    const files = await uploaded("refused");
    const held = await counts();
    expect(held.organization).toBeGreaterThan(0);
    const restored = completeRestore(files, { appUrl }, access(), undefined, deps);
    await expect(restored).rejects.toThrow("Restore needs an empty database. Nothing was changed.");
    await expect(restored).rejects.toMatchObject({ advice: expect.stringContaining("phpMyAdmin") });
    expect(await counts()).toEqual(held);
    expect(existsSync(files.runtime) || existsSync(files.migrator) || existsSync(files.cron)).toBe(false);
    expect(existsSync(files.uploads) && readdirSync(files.uploads).length).toBeFalsy();
    // The checked upload stays for another database; no load began.
    expect(readUpload(files)).toMatchObject({ complete: true });
    expect(loadStarted(files)).toBe(false);
  }, 120_000);

  it("continues after a stop once the load committed, decided by the database without the installer's record", async () => {
    const files = await uploaded("resumed");
    await emptyDatabase(migrator); // As a newly created database.
    const seen: string[] = [];
    let stopped = false;
    const stopOnce = async (id: string, run: () => Promise<unknown>) => {
      seen.push(id);
      if (id === "files" && !stopped) {
        stopped = true;
        throw new Error("Simulated stop before the files.");
      }
      return run();
    };
    await expect(completeRestore(files, { appUrl }, access(), stopOnce, deps)).rejects.toThrow("Simulated stop");
    expect(existsSync(files.runtime)).toBe(false);
    // The rows are in, so another file cannot follow; even without that record the database says so.
    expect(loadStarted(files)).toBe(true);
    rmSync(restorePaths(files).started);
    const { failed, result } = await completeRestore(files, { appUrl }, access(), stopOnce, deps);
    expect(failed).toEqual([]);
    expect(seen).toEqual(["check", "load", "files", "check", "load", "files"]);
    expect(checked.at(-1)).toEqual(access());
    expect(result).toMatchObject({ uploads: 1, summary: { version: "0.9.0", uploads: 1 }, health: ["MariaDB 11.4", "Tables match this release"],
      warnings: [] });
    await expectRestored(files);
  }, 240_000);

  it("loads an emptied database again instead of resuming into it", async () => {
    const files = await uploaded("emptied");
    await emptyDatabase(migrator);
    const stop = async (id: string, run: () => Promise<unknown>) => {
      if (id === "files") throw new Error("Simulated stop before the files.");
      return run();
    };
    await expect(completeRestore(files, { appUrl }, access(), stop, deps)).rejects.toThrow("Simulated stop");
    // Someone empties the database before Try again: the installer's record remains, but the database decides.
    await emptyDatabase(migrator);
    expect(loadStarted(files)).toBe(true);
    await completeRestore(files, { appUrl }, access(), undefined, deps);
    await expectRestored(files);
  }, 240_000);

  it("writes no website settings when moving the email settings fails, then finishes on Try again", async () => {
    const files = await uploaded("email");
    await emptyDatabase(migrator);
    let failing = true;
    const importSettings: typeof importEmailSettings = async (options) => {
      if (!failing) return importEmailSettings(options);
      failing = false;
      throw new Error("Simulated email import failure.");
    };
    await expect(completeRestore(files, { appUrl }, access(), undefined, { ...deps, importSettings }))
      .rejects.toThrow("Simulated email import failure.");
    // The installer keeps running: no rotapress.env, nothing half-written, the checked backup kept for Try again.
    expect(existsSync(files.runtime) || existsSync(`${files.runtime}.restoring`)).toBe(false);
    expect(existsSync(join(restorePaths(files).unpacked, "manifest.json"))).toBe(true);
    await completeRestore(files, { appUrl }, access(), undefined, { ...deps, importSettings });
    await expectRestored(files);
  }, 240_000);

  it("refuses sign-in sessions hidden in a download's database file and changes nothing", async () => {
    const session = `${JSON.stringify({ t: "session", r: [randomUUID(), "smuggled", "token", null, null, null, null, null] })}\n`;
    const files = await uploaded("smuggled", rebuilt((_manifest, database) => `${database}${session}`));
    await emptyDatabase(migrator);
    await expect(completeRestore(files, { appUrl }, access(), undefined, deps))
      .rejects.toThrow("The backup holds sign-in sessions or tokens, which a download never contains.");
    const held = await counts();
    expect(Object.entries(held).filter(([, total]) => total > 0).map(([table]) => table).sort()).toEqual(["transaction_lock"]);
    // The load rolled back, so another file may be chosen.
    expect(loadStarted(files)).toBe(false);
    expect(existsSync(files.runtime)).toBe(false);
  }, 240_000);

  // The newest migrations that only add or remove indexes leave every row's shape as it was before them.
  const migrations = readMariaDbMigrations();
  let older = migrations.length;
  while (older > 1 && migrations[older - 1]!.statements.every((statement: string) => /^(?:CREATE|DROP)\s+INDEX\b/iu.test(statement)))
    older -= 1;
  it.runIf(older < migrations.length)("restores a backup from an older release and migrates it to this one", async () => {
    const files = await uploaded("older", rebuilt((manifest, database) => {
      manifest.migrations = manifest.migrations.slice(0, older);
      return database;
    }));
    await emptyDatabase(migrator);
    await completeRestore(files, { appUrl }, access(), undefined, deps);
    await expectRestored(files);
    const ledger = await rows<{ tag: string }>(migrator, "SELECT tag FROM rotapress_migration ORDER BY position");
    expect(ledger.map(({ tag }) => tag)).toEqual(migrations.map(({ tag }) => tag));
  }, 240_000);
});
