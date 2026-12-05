import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError, requireRecentActor, type AuthorizationService, type TrustedActor } from "@/core/authorization/AuthorizationService";
import type { AuditRepository } from "@/core/audit/AuditRepository";
import { UpdateService } from "@/core/installation/UpdateService";
import type { Database } from "@/infrastructure/database/client";
import { UpdateFiles } from "@/infrastructure/hosting/update_files";

/*
 * C15 Settings → Updates on shared Node hosting: owners request updates and switch
 * automatic updates; administrators only see the status; the website writes the
 * owner's choice and never shows owner addresses or installer details.
 */

const owner = ["settings.manage", "ownership.manage"];
const administrator = ["settings.manage"];
const actor = { userId: "user-1", email: "owner@club.example.org", emailVerified: true, sessionId: "s",
  authenticatedAt: new Date(), authMethod: "email-otp" } as TrustedActor;
let work: string;
let data: string;
let release: string;
const record = vi.fn(async () => undefined);

function service(capabilities: string[], files: UpdateFiles | null = new UpdateFiles(data, release)) {
  const authorization = {
    require: vi.fn(async (_actor: TrustedActor, capability: string) => {
      if (!capabilities.includes(capability)) throw new DomainError("FORBIDDEN", "Not allowed.", 403);
      return { organizationId: "org-1", membershipId: "m-1", role: "owner", capabilities };
    }),
    requireRecent: requireRecentActor,
  } as unknown as AuthorizationService;
  return new UpdateService({} as Database, authorization, files, { record } as unknown as AuditRepository,
    () => new Date("2026-11-29T12:00:00.000Z"));
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-update-settings-"));
  data = join(work, "rotapress-data");
  release = join(work, "rotapress", "releases", "rotapress-0.2.0-0123456789ab-mariadb");
  mkdirSync(data, { recursive: true });
  mkdirSync(release, { recursive: true });
  writeFileSync(join(work, "rotapress", "current.json"), JSON.stringify({ release: "rotapress-0.2.0-0123456789ab-mariadb" }));
  writeFileSync(join(release, "RELEASE.json"), JSON.stringify({ version: "0.2.0" }));
  writeFileSync(join(data, "update-status.json"), JSON.stringify({
    format: 1, taskSeenAt: "2026-11-29T11:58:00.000Z", signing: true, layout: "stable",
    recipients: ["owner@club.example.org"], databaseBackup: { folder: "/home/cpuser/rotapress-data/backups/x" },
    lastCheck: { at: "2026-11-29T11:00:00.000Z", outcome: "available", message: "RotaPress 0.3.0 is available." },
    available: { version: "0.3.0", publishedAt: "2026-11-28T10:00:00.000Z", notesUrl: "https://github.com/example/rotapress/releases/tag/v0.3.0" },
  }));
});
afterEach(() => {
  record.mockClear();
  rmSync(work, { recursive: true, force: true });
});

describe("C15 update controls for shared Node hosting", () => {
  it("lets owners request an update and records who asked", async () => {
    const workspace = await service(owner).request(actor, { action: "update" });
    const saved = JSON.parse(readFileSync(join(data, "update-request.json"), "utf8"));
    expect(saved).toMatchObject({ action: "update", requestedBy: "user-1" });
    expect(saved.id).toMatch(/^[0-9a-f-]{36}$/u);
    if (process.platform !== "win32") expect(statSync(join(data, "update-request.json")).mode & 0o777).toBe(0o600);
    expect(record).toHaveBeenCalledWith({}, expect.objectContaining({ action: "update.install_requested", actorUserId: "user-1" }));
    expect(workspace).toMatchObject({ supported: true, canManage: true, version: "0.2.0", pending: { action: "update" } });
  });

  it("lets owners switch automatic updates off and on", async () => {
    await service(owner).configure(actor, { automatic: false });
    expect(JSON.parse(readFileSync(join(data, "update-settings.json"), "utf8"))).toMatchObject({ automatic: false });
    expect(await service(owner).workspace(actor)).toMatchObject({ automatic: false });
    await service(owner).configure(actor, { automatic: true });
    expect(record).toHaveBeenLastCalledWith({}, expect.objectContaining({ action: "update.automatic_enabled" }));
  });

  it("needs a recent sign-in, under the club's option, to switch automatic updates off", async () => {
    const stale = { ...actor, authenticatedAt: new Date(Date.now() - 13 * 60 * 60_000) };
    await expect(service(owner).configure(stale, { automatic: false })).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
    expect(await service(owner).workspace(actor)).toMatchObject({ automatic: true });
    expect(record).not.toHaveBeenCalled();
    // Turning them on keeps the club on new releases, so it never asks.
    await service(owner).configure(stale, { automatic: true });
    // The owner's club-wide "never" choice applies here too.
    await service(owner).configure({ ...stale, recentSignInHours: 0 }, { automatic: false });
    expect(await service(owner).workspace(actor)).toMatchObject({ automatic: false });
  });

  it("shows administrators the status but refuses their changes", async () => {
    const admin = service(administrator);
    expect(await admin.workspace(actor)).toMatchObject({ canManage: false, available: { version: "0.3.0" } });
    await expect(admin.request(actor, { action: "update" })).rejects.toThrow(DomainError);
    await expect(admin.configure(actor, { automatic: false })).rejects.toThrow(DomainError);
    expect(() => readFileSync(join(data, "update-request.json"))).toThrow();
    expect(record).not.toHaveBeenCalled();
  });

  it("never exposes owner addresses, backup paths or unexpected input", async () => {
    const text = JSON.stringify(await service(owner).workspace(actor));
    expect(text).not.toContain("owner@club.example.org");
    expect(text).not.toContain("backups");
    await expect(service(owner).request(actor, { action: "update", release: "../../x" })).rejects.toThrow();
    await expect(service(owner).request(actor, { action: "install" })).rejects.toThrow();
    await expect(service(owner).configure(actor, { automatic: "no" })).rejects.toThrow();
    // A status file is validated before display; a script link fails closed.
    writeFileSync(join(data, "update-status.json"), JSON.stringify({
      format: 1, available: { version: "0.3.0", notesUrl: "javascript:alert(1)" } }));
    expect(JSON.stringify(await service(owner).workspace(actor))).not.toContain("javascript:");
  });

  it("reports a missing update task without its command (Settings → Updates shows it to owners)", async () => {
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1 }));
    const missing = await service(owner).workspace(actor);
    expect(missing).toMatchObject({ task: { state: "missing", lastRunAt: null }, layout: "stable" });
    expect(JSON.stringify(missing)).not.toContain("--scheduled");
  });

  it("does not exist outside prebuilt releases", async () => {
    expect(await service(owner, null).workspace(actor)).toEqual({ supported: false });
    await expect(service(owner, null).request(actor, { action: "check" })).rejects.toMatchObject({ status: 404 });
  });
});
