import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackup, reserveBackupFolder } from "../../scripts/release/backup.mjs";
import { backupNamePattern, listBackups } from "../../scripts/release/backup_archive.mjs";
import { backupLimit, readBackupStatus, runBackupRequest } from "../../scripts/release/backup_task.mjs";
import { dataFiles } from "../../scripts/release/settings.mjs";
import { acquireUpdateLock } from "../../scripts/release/update_state.mjs";
import { pruneUpdateBackups } from "../../scripts/release/update_steps.mjs";
import { writeSyntheticBackup } from "../support/backup-fixture";

/*
 * M09: backups requested in Settings, made by the scheduled task: the request
 * file, free disk space, the bounded number of backups (only automatic ones are
 * deleted), one task at a time with updates, progress and plain results.
 * createBackup itself is replaced here; release:check makes and restores a real one.
 */

let work: string;
let files: ReturnType<typeof dataFiles>;
const now = new Date("2026-11-30T12:00:00.000Z");

const request = (body: Record<string, unknown> = {}) =>
  writeFileSync(files.backupRequest, JSON.stringify({ id: "0b0b3c0e-1d1a-4f2b-9c3d-123456789abc", action: "backup",
    requestedAt: "2026-11-30T11:58:00.000Z", requestedBy: "user-1", ...body }));
const stamp = (index: number) => `rotapress-202611${String(10 + index).padStart(2, "0")}T120000Z`;

/** Stand-in for createBackup: a finished folder named after the current time. */
function maker() {
  return vi.fn(async ({ reason, progress }: { reason: string; progress: (step: string, folder: string) => void }) => {
    for (const step of ["database", "uploads", "settings"]) progress(step, join(files.backups, "rotapress-20261130T120000Z"));
    // The folder being written is recorded by name, never as a path.
    expect(readBackupStatus(files).running).toMatchObject({ step: "settings", folder: "rotapress-20261130T120000Z" });
    const made = writeSyntheticBackup(files.backups, "rotapress-20261130T120000Z", { reason, uploads: 3 });
    return { folder: made.folder, tables: 2, uploads: 3 };
  });
}
const deps = (overrides: Record<string, unknown> = {}) => ({
  now: () => now, freeBytes: () => 10 * 1024 ** 3, databaseBytes: async () => 5 * 1024 ** 2, createBackup: maker(), ...overrides,
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-backup-task-"));
  files = dataFiles(join(work, "rotapress-data"));
  mkdirSync(files.backups, { recursive: true });
  mkdirSync(files.uploads, { recursive: true });
  writeFileSync(files.runtime, 'DATABASE_URL="mariadb://app:x@127.0.0.1:1/club"\n');
  writeFileSync(files.migrator, 'MIGRATION_DATABASE_URL="mariadb://migrator:x@127.0.0.1:1/club"\n');
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("M09 backups requested in Settings", () => {
  it("takes the owner's request and makes a backup with progress and a plain result", async () => {
    request();
    const make = maker();
    const result = await runBackupRequest({ files, release: { version: "0.1.40" }, deps: deps({ createBackup: make }) });
    expect(result).toMatchObject({ outcome: "created" });
    expect(make).toHaveBeenCalledWith(expect.objectContaining({ reason: "owner", release: { version: "0.1.40" },
      migratorUrl: "mariadb://migrator:x@127.0.0.1:1/club" }));
    expect(existsSync(files.backupRequest)).toBe(false);
    const status = readBackupStatus(files);
    expect(status).toMatchObject({ running: null, lastResult: { outcome: "created", at: now.toISOString(),
      message: "Backed up the database (2 tables) and 3 uploaded files." } });
    const text = readFileSync(files.backupStatus, "utf8");
    expect(text).not.toContain(work.replaceAll("\\", "\\\\"));
    expect(text).not.toContain("migrator");
    // Without a request the task does nothing, not even take the lock.
    expect(await runBackupRequest({ files, deps: deps() })).toEqual({ outcome: "idle" });
  });

  it("ignores stale, malformed and linked requests without following them", async () => {
    const make = maker();
    for (const body of [{ requestedAt: "2026-11-28T11:00:00.000Z" }, { action: "restore" }, { id: "../../x" }]) {
      request(body);
      expect(await runBackupRequest({ files, deps: deps({ createBackup: make }) })).toEqual({ outcome: "idle" });
      expect(existsSync(files.backupRequest)).toBe(false);
    }
    try {
      const outside = join(work, "outside.json");
      writeFileSync(outside, JSON.stringify({ id: "0b0b3c0e-1d1a-4f2b-9c3d-123456789abc", action: "backup",
        requestedAt: now.toISOString() }));
      symlinkSync(outside, files.backupRequest);
      expect(await runBackupRequest({ files, deps: deps({ createBackup: make }) })).toEqual({ outcome: "idle" });
      expect(existsSync(outside)).toBe(true);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error; // Windows without link privileges.
    }
    expect(make).not.toHaveBeenCalled();
  });

  it("checks the free disk space first and changes nothing when it is short", async () => {
    request();
    writeFileSync(join(files.uploads, "0b0b3c0e-1d1a-4f2b-9c3d-123456789abc.webp"), Buffer.alloc(1024));
    // An ended run in Terminal left a folder without a manifest: the advice names it.
    mkdirSync(join(files.backups, "rotapress-20261129T010000Z"));
    const make = maker();
    const result = await runBackupRequest({ files, deps: deps({ createBackup: make, freeBytes: () => 50 * 1024 ** 2 }) });
    expect(result).toMatchObject({ outcome: "failed" });
    const message = readBackupStatus(files).lastResult.message;
    expect(message).toMatch(/^There is not enough free disk space for a backup: about 111 MB is needed and 50 MB is free\./u);
    expect(message).toContain("The folder rotapress-20261129T010000Z is an unfinished backup without a manifest.json");
    expect(existsSync(join(files.backups, "rotapress-20261129T010000Z"))).toBe(true);
    expect(make).not.toHaveBeenCalled();
  });

  it("keeps a bounded number of backups and deletes only the oldest automatic ones", async () => {
    for (let index = 0; index < 3; index += 1) writeSyntheticBackup(files.backups, stamp(index), { reason: "update" });
    for (let index = 3; index < backupLimit; index += 1) writeSyntheticBackup(files.backups, stamp(index), { reason: "owner" });
    request();
    const result = await runBackupRequest({ files, deps: deps() });
    expect(result.message).toContain("deleted 1 older backup taken before updates");
    const kept = listBackups(files.backups).map((backup) => backup.name);
    expect(kept).toHaveLength(backupLimit);
    expect(kept).not.toContain(stamp(0));
    expect(kept).toContain(stamp(1));
  });

  it("never deletes owner or Terminal backups: it refuses when they reach the limit", async () => {
    for (let index = 0; index < backupLimit; index += 1)
      writeSyntheticBackup(files.backups, stamp(index), { reason: index % 2 ? "owner" : "operator" });
    writeSyntheticBackup(files.backups, "rotapress-20261101T120000Z", { reason: "deploy" });
    request();
    const make = maker();
    expect(await runBackupRequest({ files, deps: deps({ createBackup: make }) })).toMatchObject({ outcome: "failed" });
    expect(readBackupStatus(files).lastResult.message).toMatch(/^RotaPress keeps at most 10 backups, and 11 are ones it never deletes itself/u);
    expect(make).not.toHaveBeenCalled();
    expect(readdirSync(files.backups)).toHaveLength(backupLimit + 1);
  });

  it("never deletes the newest update backup or the one a stopped database update needs", async () => {
    // update-status.json names the oldest update backup for the retry of a stopped migration.
    for (let index = 0; index < 4; index += 1) writeSyntheticBackup(files.backups, stamp(index), { reason: "update" });
    for (let index = 4; index < backupLimit; index += 1) writeSyntheticBackup(files.backups, stamp(index), { reason: "owner" });
    writeFileSync(files.updateStatus, JSON.stringify({ format: 1, databaseBackup: { release: "x", folder: join(files.backups, stamp(0)) } }));
    request();
    expect(await runBackupRequest({ files, deps: deps() })).toMatchObject({ outcome: "created" });
    const kept = listBackups(files.backups).map((backup) => backup.name);
    expect(kept).toHaveLength(backupLimit);
    expect(kept).toEqual(expect.arrayContaining([stamp(0), stamp(3)]));
    expect(kept).not.toContain(stamp(1));
    // With nine owner backups, the 10th would need those two deleted: it is refused instead.
    rmSync(files.backups, { recursive: true });
    for (let index = 0; index < 9; index += 1) writeSyntheticBackup(files.backups, stamp(index + 2), { reason: "owner" });
    for (const index of [0, 1]) writeSyntheticBackup(files.backups, stamp(index), { reason: "update" });
    request();
    const make = maker();
    expect(await runBackupRequest({ files, deps: deps({ createBackup: make }) })).toMatchObject({ outcome: "failed" });
    expect(make).not.toHaveBeenCalled();
    expect(listBackups(files.backups)).toHaveLength(11);
  });

  it("waits while an update holds the lock and keeps the request", async () => {
    request();
    const lock = acquireUpdateLock(files);
    try {
      expect(await runBackupRequest({ files, deps: deps() })).toMatchObject({ outcome: "busy" });
      expect(existsSync(files.backupRequest)).toBe(true);
    } finally {
      lock?.release();
    }
    expect(await runBackupRequest({ files, deps: deps() })).toMatchObject({ outcome: "created" });
  });

  it("clears progress left by a run that was ended, so the owner can try again", async () => {
    writeFileSync(files.backupStatus, JSON.stringify({ format: 1, running: { step: "database", startedAt: "2026-11-30T11:00:00.000Z" } }));
    expect(await runBackupRequest({ files, deps: deps() })).toEqual({ outcome: "idle" });
    expect(readBackupStatus(files)).toMatchObject({ running: null, lastResult: { outcome: "failed",
      message: "The last backup was interrupted before it finished. Choose Back up now to try again." } });
    // The unfinished folder an ended run was writing is removed; a finished one never is.
    const unfinished = join(files.backups, "rotapress-20261130T110000Z");
    mkdirSync(unfinished);
    writeFileSync(join(unfinished, "database.jsonl"), "{}\n");
    writeFileSync(files.backupStatus, JSON.stringify({ format: 1,
      running: { step: "database", startedAt: "2026-11-30T11:00:00.000Z", folder: "rotapress-20261130T110000Z" } }));
    await runBackupRequest({ files, deps: deps() });
    expect(existsSync(unfinished)).toBe(false);
    expect(readBackupStatus(files).lastResult.message).toBe(
      "The last backup was interrupted before it finished; its unfinished files were removed. Choose Back up now to try again.");
    const finished = writeSyntheticBackup(files.backups, "rotapress-20261130T113000Z");
    for (const folder of ["rotapress-20261130T113000Z", "../rotapress-data", "uploads"]) {
      writeFileSync(files.backupStatus, JSON.stringify({ format: 1, running: { step: "settings", startedAt: now.toISOString(), folder } }));
      await runBackupRequest({ files, deps: deps() });
    }
    expect(existsSync(join(finished.folder, "manifest.json"))).toBe(true);
    expect(existsSync(files.uploads)).toBe(true);
    // While a live run holds the lock, its progress stays.
    writeFileSync(files.backupStatus, JSON.stringify({ format: 1, running: { step: "uploads", startedAt: now.toISOString() } }));
    const lock = acquireUpdateLock(files);
    try {
      expect(await runBackupRequest({ files, deps: deps() })).toMatchObject({ outcome: "busy" });
      expect(readBackupStatus(files).running).toMatchObject({ step: "uploads" });
    } finally {
      lock?.release();
    }
  });

  it("reports an unexpected stop by its code only", async () => {
    request();
    const failing = vi.fn(async () => {
      throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1 (secret detail)"), { code: "ECONNREFUSED" });
    });
    await runBackupRequest({ files, deps: deps({ createBackup: failing }) });
    expect(readBackupStatus(files).lastResult).toMatchObject({ outcome: "failed",
      message: "The backup stopped unexpectedly (ECONNREFUSED). Nothing was kept; choose Back up now to try again." });
  });

  it("removes an unfinished backup folder when the backup stops", async () => {
    await expect(createBackup({ files, migratorUrl: "mariadb://migrator:x@127.0.0.1:1/club" })).rejects.toThrow();
    expect(readdirSync(files.backups)).toEqual([]);
  });

  it("gives backups started in the same second their own folders, in time order", () => {
    // A backup in Terminal, then one before an update, then Back up now, all within one second.
    const second = new Date("2026-11-30T12:00:00.250Z");
    const folders = [0, 1, 2].map(() => reserveBackupFolder(files.backups, second).split(/[\\/]/u).at(-1)!);
    expect(folders).toEqual(["rotapress-20261130T120000Z", "rotapress-20261130T120000Z-02", "rotapress-20261130T120000Z-03"]);
    expect(folders.every((name) => backupNamePattern.test(name))).toBe(true);
    for (const [index, name] of folders.entries())
      writeSyntheticBackup(files.backups, name, { reason: index === 0 ? "operator" : "update" });
    // Newest first, so retention and the list see the later backups as newer.
    expect(listBackups(files.backups).map((backup) => backup.name)).toEqual([...folders].reverse());
    // An older updater's pruning keeps the newest update backup and never touches Terminal backups.
    pruneUpdateBackups(files, 1);
    expect(readdirSync(files.backups).sort()).toEqual([folders[0], folders[2]]);
    // A name that is taken by something else (a file, for example) is skipped too.
    writeFileSync(join(files.backups, "rotapress-20261130T120000Z-04"), "");
    expect(reserveBackupFolder(files.backups, second)).toMatch(/rotapress-20261130T120000Z-02$/u);
    expect(reserveBackupFolder(files.backups, second)).toMatch(/rotapress-20261130T120000Z-05$/u);
    for (const name of ["rotapress-20261130T120000Z-2", "rotapress-20261130T120000Z-100", "rotapress-20261130T120000Z-ab"])
      expect(backupNamePattern.test(name)).toBe(false);
  });
});
