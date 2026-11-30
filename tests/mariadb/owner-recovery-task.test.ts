import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecoveryRefused } from "../../scripts/release/owner_recovery.mjs";
import { runOwnerRecoveryRequest } from "../../scripts/release/owner_recovery_task.mjs";
import { dataFiles } from "../../scripts/release/settings.mjs";

/*
 * M10: the scheduled task's side of owner recovery started on /recovery, without
 * a database: which request files it takes, what it refuses before using the
 * installer account, and what it records. owner-recovery.test.ts runs the
 * claim, the sessions and the audit on real MariaDB.
 */

let work: string;
let files: ReturnType<typeof dataFiles>;
const now = new Date("2026-11-30T12:00:00.000Z");
const valid = () => ({
  format: 1, id: randomUUID(), userId: "owner-user", claimHash: "a".repeat(64), keepSessionId: "session-1",
  requestedAt: "2026-11-30T11:58:00.000Z",
});
const request = (body: Record<string, unknown> = {}) =>
  writeFileSync(files.recoveryRequest, JSON.stringify({ ...valid(), ...body }));
const status = () => JSON.parse(readFileSync(files.recoveryStatus, "utf8"));

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-recovery-task-"));
  files = dataFiles(join(work, "rotapress-data"));
  mkdirSync(files.directory, { recursive: true });
  writeFileSync(files.migrator, 'MIGRATION_DATABASE_URL="mariadb://migrator:x@127.0.0.1:1/club"\n');
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("M10 owner recovery requested on the website", () => {
  it("is idle without a request and issues a fresh one with the installer account, recording only identifiers", async () => {
    const recover = vi.fn(async () => ({ recoveryId: "0b0b3c0e-1d1a-4f2b-9c3d-123456789abc" }));
    expect(await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover } })).toEqual({ outcome: "idle" });
    expect(existsSync(files.recoveryStatus)).toBe(false);
    const sent = valid();
    request(sent);
    const result = await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover } });
    expect(result).toMatchObject({ outcome: "issued" });
    expect(recover).toHaveBeenCalledWith("mariadb://migrator:x@127.0.0.1:1/club", {
      id: sent.id, userId: "owner-user", claimHash: "a".repeat(64), keepSessionId: "session-1", expired: false,
    });
    expect(existsSync(files.recoveryRequest)).toBe(false);
    expect(status()).toEqual({ format: 1, lastResult: { requestId: sent.id, userId: "owner-user", sessionId: "session-1",
      at: now.toISOString(),
      outcome: "issued", recoveryId: "0b0b3c0e-1d1a-4f2b-9c3d-123456789abc", message: expect.stringContaining("15 minutes") } });
    expect(readFileSync(files.recoveryStatus, "utf8")).not.toContain("a".repeat(64));
    // Taken once: the next run is idle.
    expect(await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover } })).toEqual({ outcome: "idle" });
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it("refuses a stale or future request without the database, and drops one of another shape", async () => {
    const recover = vi.fn(async () => ({ recoveryId: randomUUID() }));
    const deps = { now: () => now, recover };
    request({ requestedAt: "2026-11-30T11:29:00.000Z" });
    expect(await runOwnerRecoveryRequest({ files, deps })).toMatchObject({ outcome: "refused" });
    expect(status().lastResult).toMatchObject({ outcome: "refused", recoveryId: null, message: expect.stringContaining("30 minutes") });
    request({ requestedAt: "2026-11-30T12:02:00.000Z" });
    expect(await runOwnerRecoveryRequest({ files, deps })).toMatchObject({ outcome: "refused" });
    for (const shape of [{ format: 2 }, { userId: "not an id!" }, { claimHash: "A".repeat(64) }, { keepSessionId: "" },
      { requestedAt: "yesterday" }, { id: "1" }]) {
      request(shape);
      expect(await runOwnerRecoveryRequest({ files, deps })).toEqual({ outcome: "dropped" });
      expect(existsSync(files.recoveryRequest)).toBe(false);
    }
    writeFileSync(files.recoveryRequest, "not json");
    expect(await runOwnerRecoveryRequest({ files, deps })).toEqual({ outcome: "dropped" });
    writeFileSync(files.recoveryRequest, JSON.stringify({ ...valid(), padding: "x".repeat(5000) }));
    expect(await runOwnerRecoveryRequest({ files, deps })).toEqual({ outcome: "dropped" });
    expect(recover).not.toHaveBeenCalled();
  });

  it("shows its own refusals as written and other failures by code only", async () => {
    request();
    const refused = vi.fn(async () => {
      throw new RecoveryRefused("Owner membership changed; recovery was not issued.");
    });
    expect(await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover: refused } })).toEqual({
      outcome: "refused", message: "Owner membership changed; recovery was not issued." });
    request();
    const driver = vi.fn(async () => {
      throw Object.assign(new Error("connect ECONNREFUSED owner@rotapress-example.org"), { code: "ECONNREFUSED" });
    });
    const failed = await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover: driver } });
    expect(failed).toEqual({ outcome: "refused",
      message: "Recovery stopped unexpectedly (ECONNREFUSED). Nothing was changed; ask for a new recovery link." });
    expect(readFileSync(files.recoveryStatus, "utf8")).not.toContain("rotapress-example.org");
    rmSync(files.migrator);
    request();
    expect(await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover: driver } })).toMatchObject({
      outcome: "refused", message: "RotaPress is not installed in this data folder." });
  });

  // Creating symbolic links on Windows needs extra rights; CI runs this on Linux.
  it.skipIf(process.platform === "win32")("removes a link in place of the request without following it", async () => {
    const recover = vi.fn(async () => ({ recoveryId: randomUUID() }));
    const elsewhere = join(work, "elsewhere.json");
    writeFileSync(elsewhere, JSON.stringify(valid()));
    symlinkSync(elsewhere, files.recoveryRequest);
    expect(await runOwnerRecoveryRequest({ files, deps: { now: () => now, recover } })).toEqual({ outcome: "dropped" });
    expect(existsSync(files.recoveryRequest)).toBe(false);
    expect(existsSync(elsewhere)).toBe(true);
    expect(recover).not.toHaveBeenCalled();
  });
});
