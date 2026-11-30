import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError, type AuthorizationService, type TrustedActor } from "@/core/authorization/AuthorizationService";
import type { AuditRepository } from "@/core/audit/AuditRepository";
import { BackupService } from "@/core/installation/BackupService";
import type { Database } from "@/infrastructure/database/client";
import { BackupFiles } from "@/infrastructure/hosting/backup_files";
import { UpdateFiles } from "@/infrastructure/hosting/update_files";
import { readArchive, syntheticSettings, writeSyntheticBackup } from "../support/backup-fixture";

/*
 * C15 Settings → Backups on shared Node hosting: owners ask for backups and
 * download them with a recent sign-in; administrators only see the status; the
 * website writes a fixed request file and streams downloads without the installer
 * account, the database password or the backups' paths.
 */

const owner = ["settings.manage", "ownership.manage"];
const administrator = ["settings.manage"];
const now = new Date("2026-11-30T12:05:00.000Z");
const actor = (authenticatedAt = new Date()) => ({ userId: "user-1", email: "owner@club.example.org", emailVerified: true,
  sessionId: "s", authenticatedAt, authMethod: "email-otp" }) as TrustedActor;
const key = "synthetic-download-key-0123456789-abcdefghijklmnop";
let work: string;
let data: string;
let backups: string;
const record = vi.fn(async () => undefined);

function service(capabilities: string[], files: BackupFiles | null = new BackupFiles(data, key)) {
  const authorization = {
    require: vi.fn(async (_actor: TrustedActor, capability: string) => {
      if (!capabilities.includes(capability)) throw new DomainError("ACCESS_DENIED", "Not allowed.", 403);
      return { organizationId: "org-1", membershipId: "m-1", role: "owner", capabilities };
    }),
  } as unknown as AuthorizationService;
  const release = join(work, "rotapress", "releases", "rotapress-0.1.40-0123456789ab-mariadb");
  return new BackupService({} as Database, authorization, files, new UpdateFiles(data, release),
    { record } as unknown as AuditRepository, () => now);
}

const taskSeen = (at = "2026-11-30T12:00:00.000Z") =>
  writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, taskSeenAt: at }));
const linksAllowed = () => {
  try {
    symlinkSync(join(work, "probe-target"), join(work, "probe-link"));
    return true;
  } catch {
    return false; // Windows without the privilege to create links.
  }
};

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-backup-settings-"));
  data = join(work, "rotapress-data");
  backups = join(data, "backups");
  mkdirSync(backups, { recursive: true });
  taskSeen();
  writeSyntheticBackup(backups, "rotapress-20261129T080000Z", { reason: "update", createdAt: "2026-11-29T08:00:00.000Z" });
  writeSyntheticBackup(backups, "rotapress-20261130T120000Z", { reason: "owner", createdAt: "2026-11-30T12:00:00.000Z" });
  // Unfinished (no manifest yet) and unrelated folders are not backups.
  mkdirSync(join(backups, "rotapress-20261130T120500Z"));
  mkdirSync(join(backups, "notes"));
});
afterEach(() => {
  record.mockClear();
  vi.doUnmock("@/core/config");
  vi.doUnmock("@/composition/services");
  vi.doUnmock("@/core/auth/actor");
  rmSync(work, { recursive: true, force: true });
});

describe("C15 backups from Settings on shared Node hosting", () => {
  it("lets owners ask for one backup at a time and records who asked", async () => {
    const workspace = await service(owner).request(actor(), {});
    const saved = JSON.parse(readFileSync(join(data, "backup-request.json"), "utf8"));
    expect(saved).toMatchObject({ action: "backup", requestedBy: "user-1", requestedAt: now.toISOString() });
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/u);
    if (process.platform !== "win32") expect(statSync(join(data, "backup-request.json")).mode & 0o777).toBe(0o600);
    expect(record).toHaveBeenCalledWith({}, expect.objectContaining({ action: "backup.requested", actorUserId: "user-1" }));
    expect(workspace).toMatchObject({ supported: true, canManage: true, canDownload: true, pending: { requestedAt: now.toISOString() } });
    await expect(service(owner).request(actor(), {})).rejects.toMatchObject({ code: "BACKUP_PENDING", status: 409 });
    // The request takes no browser input: no names, paths or other fields.
    rmSync(join(data, "backup-request.json"));
    await expect(service(owner).request(actor(), { folder: "../../etc" })).rejects.toThrow();
  });

  it("shows administrators the status and list but refuses their requests and downloads", async () => {
    const admin = service(administrator);
    const workspace = await admin.workspace(actor());
    expect(workspace).toMatchObject({ canManage: false, canDownload: false });
    if (workspace.supported) {
      expect(workspace.backups).toHaveLength(2);
      expect(workspace.backups.every((backup) => backup.id === null)).toBe(true);
    }
    const id = (await service(owner).workspace(actor()));
    const ownerId = id.supported ? id.backups[0]!.id! : "";
    await expect(admin.request(actor(), {})).rejects.toThrow(DomainError);
    await expect(admin.download(actor(), ownerId)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(() => readFileSync(join(data, "backup-request.json"))).toThrow();
    expect(record).not.toHaveBeenCalled();
  });

  it("lists finished backups newest first without folder names or paths", async () => {
    const workspace = await service(owner).workspace(actor());
    if (!workspace.supported) throw new Error("expected backups");
    expect(workspace.backups.map((backup) => [backup.createdAt, backup.kind])).toEqual([
      ["2026-11-30T12:00:00.000Z", "owner"], ["2026-11-29T08:00:00.000Z", "update"]]);
    expect(workspace.backups[0]).toMatchObject({ tables: 2, rows: 3, uploads: 2, version: "0.1.40" });
    expect(workspace.backups[0]!.id).toMatch(/^[A-Za-z0-9_-]{32}$/u);
    const text = JSON.stringify(workspace);
    for (const hidden of ["rotapress-2026", "backups/", "backups\\\\", "rotapress-data", "runtime-password", "cpuser"])
      expect(text).not.toContain(hidden);
  });

  it("downloads a backup in the restore format without the installer account or database password", async () => {
    const workspace = await service(owner).workspace(actor());
    if (!workspace.supported) throw new Error("expected backups");
    const download = await service(owner).download(actor(), workspace.backups[0]!.id!);
    expect(download.filename).toBe("rotapress-backup-20261130T120000Z.tar.gz");
    const entries = readArchive(await buffer(download.stream));
    const root = "rotapress-backup-20261130T120000Z";
    const original = join(backups, "rotapress-20261130T120000Z");
    expect([...entries.keys()]).toEqual(expect.arrayContaining([
      `${root}/`, `${root}/manifest.json`, `${root}/database.jsonl`, `${root}/uploads/`, `${root}/settings/`,
      `${root}/settings/rotapress.env`, `${root}/settings/cron.curl`]));
    expect(entries.has(`${root}/settings/migrator.env`)).toBe(false);
    expect(entries.get(`${root}/database.jsonl`)).toEqual(readFileSync(join(original, "database.jsonl")));
    const manifest = JSON.parse(String(entries.get(`${root}/manifest.json`)));
    for (const upload of manifest.uploads)
      expect(entries.get(`${root}/uploads/${upload.name}`)).toEqual(readFileSync(join(original, "uploads", upload.name)));
    expect(manifest.settings).toEqual(["rotapress.env", "cron.curl"]);
    const settings = String(entries.get(`${root}/settings/rotapress.env`));
    expect(settings).toContain("BETTER_AUTH_SECRET=");
    expect(settings).toContain("INTEGRATION_ENCRYPTION_KEY=");
    const everything = Buffer.concat([...entries.values()]).toString("utf8");
    for (const withheld of ["runtime-password-1234", "migrator-password-5678", "DATABASE_URL", "/home/cpuser"])
      expect(everything).not.toContain(withheld);
    expect(String(entries.get(`${root}/settings/cron.curl`))).toBe(syntheticSettings.cron);
    expect(record).toHaveBeenCalledWith({}, expect.objectContaining({ action: "backup.downloaded", targetId: "2026-11-30T12:00:00.000Z" }));
  });

  it("needs a recent sign-in to download", async () => {
    const stale = actor(new Date(Date.now() - 13 * 60 * 60_000));
    const workspace = await service(owner).workspace(stale);
    expect(workspace).toMatchObject({ canManage: true, canDownload: false });
    const id = workspace.supported ? workspace.backups[0]!.id! : "";
    await expect(service(owner).download(stale, id)).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
    expect(record).not.toHaveBeenCalled();
  });

  it("refuses download identifiers that are not from the owner's list", async () => {
    for (const id of ["rotapress-20261130T120000Z", "../backups/rotapress-20261130T120000Z", "..%2F..%2Frotapress.env",
      "A".repeat(32), "", "/etc/passwd"])
      await expect(service(owner).download(actor(), id)).rejects.toMatchObject({ code: "BACKUP_NOT_FOUND", status: 404 });
    // Another installation's key gives other identifiers.
    const other = await service(owner, new BackupFiles(data, `${key}-other`)).workspace(actor());
    const foreign = other.supported ? other.backups[0]!.id! : "";
    await expect(service(owner).download(actor(), foreign)).rejects.toMatchObject({ status: 404 });
  });

  it("never follows links: the request file is replaced and linked backups or files are not served", async () => {
    if (!linksAllowed()) return;
    const outside = join(work, "outside.txt");
    writeFileSync(outside, "keep");
    symlinkSync(outside, join(data, "backup-request.json"));
    await service(owner).request(actor(), {});
    expect(readFileSync(outside, "utf8")).toBe("keep");
    expect(JSON.parse(readFileSync(join(data, "backup-request.json"), "utf8")).action).toBe("backup");
    // A linked backup folder is not listed; a linked upload stops the download before it starts.
    const elsewhere = writeSyntheticBackup(work, "rotapress-20261130T130000Z");
    symlinkSync(elsewhere.folder, join(backups, "rotapress-20261130T130000Z"));
    const workspace = await service(owner).workspace(actor());
    expect(workspace.supported && workspace.backups).toHaveLength(2);
    const upload = workspace.supported ? join(backups, "rotapress-20261130T120000Z", "uploads") : "";
    const [first] = JSON.parse(readFileSync(join(upload, "..", "manifest.json"), "utf8")).uploads;
    rmSync(join(upload, first.name));
    symlinkSync(outside, join(upload, first.name));
    const id = workspace.supported ? workspace.backups[0]!.id! : "";
    await expect(service(owner).download(actor(), id)).rejects.toMatchObject({ status: 404 });
  });

  it("needs the update task before a request", async () => {
    rmSync(join(data, "update-status.json"));
    const workspace = await service(owner).workspace(actor());
    expect(workspace).toMatchObject({ task: { state: "missing" } });
    await expect(service(owner).request(actor(), {})).rejects.toMatchObject({ code: "BACKUP_TASK_MISSING" });
    taskSeen("2026-11-30T10:00:00.000Z");
    expect(await service(owner).workspace(actor())).toMatchObject({ task: { state: "late" } });
  });

  it("does not exist outside prebuilt releases", async () => {
    expect(await service(owner, null).workspace(actor())).toEqual({ supported: false });
    await expect(service(owner, null).request(actor(), {})).rejects.toMatchObject({ status: 404 });
    await expect(service(owner, null).download(actor(), "A".repeat(32))).rejects.toMatchObject({ status: 404 });
  });

  it("streams downloads with no-store and refuses requests without a session", async () => {
    const download = vi.fn(async () => ({ filename: "rotapress-backup-20261130T120000Z.tar.gz",
      stream: (await import("node:stream")).Readable.from([Buffer.from("archive")]) }));
    let signedIn = true;
    vi.resetModules();
    vi.doMock("@/core/config", async () => (await import("../support/config")).boundaryConfig());
    vi.doMock("@/composition/services", () => ({ services: { backups: { download } } }));
    vi.doMock("@/core/auth/actor", () => ({ getActor: async () => (signedIn ? actor() : null) }));
    const { GET } = await import("../../src/app/api/admin/settings/backup/[id]/route");
    const context = { params: Promise.resolve({ id: "A".repeat(32) }) };
    const response = await GET(new Request("http://127.0.0.1:3000/api/admin/settings/backup/x"), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="rotapress-backup-20261130T120000Z.tar.gz"');
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("archive");
    signedIn = false;
    const refused = await GET(new Request("http://127.0.0.1:3000/api/admin/settings/backup/x"), context);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(download).toHaveBeenCalledTimes(1);
  });
});
