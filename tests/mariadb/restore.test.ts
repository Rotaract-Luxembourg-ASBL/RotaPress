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
import { applyMariaDbMigrations } from "../../scripts/mariadb/migrations.mjs";
import { createBackup } from "../../scripts/release/backup.mjs";
import { backupArchive, withheldTables } from "../../scripts/release/backup_archive.mjs";
import { completeRestore } from "../../scripts/release/restore_steps.mjs";
import { appendPiece, beginUpload, readUpload, restorePaths } from "../../scripts/release/restore_upload.mjs";
import { cronConfig, dataFiles, envText, settingsPath } from "../../scripts/release/settings.mjs";
import { emptyDatabase, mariaDbTargets, openSession, rows, type MariaDbTargets } from "./harness";

/*
 * M12 restoring a backup in the shared-hosting installer on real MariaDB 11.4: an
 * installed club is backed up, downloaded as from Settings → Backups and uploaded
 * in pieces; the installer's steps restore it into an empty database (the Terminal
 * restore underneath), continue safely after a stop once its rows are loaded, and
 * refuse a database that holds data without changing it. Synthetic data only, in
 * the dedicated rehearsal database.
 */

const appUrl = "https://club.rotapress-example.org";
const authSecret = randomBytes(32).toString("base64url");
const cronKey = randomBytes(32).toString("base64url");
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

/** An installed club with an owner who has signed in, as the website leaves it. */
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
}

/** One upload request's body, as the installer reads it. */
async function* body(piece: Buffer) {
  yield piece;
}

/** A data folder as the installer leaves it once the owner's download is uploaded. */
async function uploaded(name: string) {
  const files = dataFiles(join(work, name));
  mkdirSync(files.directory, { recursive: true });
  const half = Math.floor(archive.length / 2);
  beginUpload(files, { name: "rotapress-backup.tar.gz", size: archive.length });
  await appendPiece(files, 0, body(archive.subarray(0, half)));
  const done = await appendPiece(files, half, body(archive.subarray(half)));
  expect(done).toMatchObject({ complete: true, summary: { version: "0.9.0" } });
  return files;
}
const access = () => ({ migratorUrl: targets.rehearsalMigrator, runtimeUrl: targets.rehearsalRuntime });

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
  writeFileSync(source.runtime, envText({ DATABASE_ENGINE: "mariadb", DATABASE_URL: targets.rehearsalRuntime, APP_URL: appUrl,
    BETTER_AUTH_SECRET: authSecret, INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"), ROTAPRESS_DATA_DIR: settingsPath(source.directory) }));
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

describe("M12 restoring a backup in the installer on real MariaDB 11.4", () => {
  it("refuses a database that holds data and changes nothing", async () => {
    const files = await uploaded("refused");
    const held = await counts();
    expect(held.organization).toBeGreaterThan(0);
    await expect(completeRestore(files, { appUrl }, access(), undefined, deps))
      .rejects.toThrow("Restore needs an empty database. Nothing was changed.");
    expect(await counts()).toEqual(held);
    expect(existsSync(files.runtime) || existsSync(files.migrator) || existsSync(files.cron)).toBe(false);
    expect(existsSync(files.uploads) && readdirSync(files.uploads).length).toBeFalsy();
    // The checked upload stays for another database.
    expect(readUpload(files)).toMatchObject({ complete: true });
  }, 120_000);

  it("restores the club into an empty database, continuing safely after a stop once its rows are loaded", async () => {
    const files = await uploaded("restored");
    await emptyDatabase(migrator); // As a newly created database.
    const seen: string[] = [];
    let stopped = false;
    const stopOnce = async (id: string, work: () => Promise<unknown>) => {
      seen.push(id);
      if (id === "files" && !stopped) {
        stopped = true;
        throw new Error("Simulated stop before the files.");
      }
      return work();
    };
    await expect(completeRestore(files, { appUrl }, access(), stopOnce, deps)).rejects.toThrow("Simulated stop");
    expect(existsSync(files.runtime)).toBe(false);
    // Try again: the rows this backup loaded into this database are not refused as someone else's data.
    const { failed, result } = await completeRestore(files, { appUrl }, access(), stopOnce, deps);
    expect(failed).toEqual([]);
    expect(seen).toEqual(["check", "load", "files", "check", "load", "files"]);
    expect(checked.at(-1)).toEqual(access());
    expect(result).toMatchObject({ uploads: 1, summary: { version: "0.9.0", uploads: 1 }, health: ["MariaDB 11.4", "Tables match this release"] });
    // Every club table as before; sign-in sessions and codes are not in a download.
    const after = await counts();
    for (const [table, total] of Object.entries(before)) expect([table, after[table]]).toEqual([table, withheldTables.has(table) ? 0 : total]);
    const [owner] = await rows<{ email: string }>(migrator, "SELECT email FROM `user` WHERE email = ?", [ownerEmail]);
    expect(owner?.email).toBe(ownerEmail);
    const [installation] = await rows<{ completedAt: Date | null }>(migrator, "SELECT completed_at AS completedAt FROM installation");
    expect(installation?.completedAt).not.toBeNull();
    // The club's keys come back with the new database account; the upload is gone from the data folder.
    const settings = parseEnv(readFileSync(files.runtime, "utf8"));
    expect(settings).toMatchObject({ BETTER_AUTH_SECRET: authSecret, DATABASE_URL: targets.rehearsalRuntime, APP_URL: appUrl });
    expect(readFileSync(files.cron, "utf8")).toContain(cronKey);
    expect(readdirSync(files.uploads)).toHaveLength(1);
    expect(existsSync(restorePaths(files).folder)).toBe(false);
  }, 240_000);
});
