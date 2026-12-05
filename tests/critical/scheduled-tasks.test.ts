import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError, requireRecentActor, type AuthorizationService, type TrustedActor } from "@/core/authorization/AuthorizationService";
import type { AuditRepository } from "@/core/audit/AuditRepository";
import { ScheduledTaskService } from "@/core/installation/ScheduledTaskService";
import type { Database } from "@/infrastructure/database/client";
import { HostingSchedule } from "@/infrastructure/hosting/hosting_schedule";
import { scheduledTaskStatus } from "@/infrastructure/hosting/scheduled_runs";
import { UpdateFiles } from "@/infrastructure/hosting/update_files";
import { consentFor, jobsCommand } from "../../scripts/release/crontab.mjs";
import { crontabStandIn } from "../release/crontab-stand-in.mjs";

/*
 * C15 Settings → Updates, scheduled tasks on shared Node hosting: owners and
 * administrators see whether the jobs and update tasks run; only owners see the
 * commands and may add the missing tasks to the hosting account's crontab, after
 * agreeing to the exact lines. Audited; a task counts only once it has run. The
 * crontab is a stand-in (tests/release/fake-crontab.mjs), never a real one.
 */

const owner = ["settings.manage", "ownership.manage"];
const administrator = ["settings.manage"];
const actor = { userId: "user-1", email: "owner@club.example.org", emailVerified: true, sessionId: "s",
  authenticatedAt: new Date(), authMethod: "email-otp" } as TrustedActor;
const now = new Date("2026-11-30T12:00:00.000Z");
let work: string;
let data: string;
let release: string;
let fake: ReturnType<typeof crontabStandIn>;
const record = vi.fn(async () => undefined);

function service(capabilities: string[], env: Record<string, string> = { ROTAPRESS_CRONTAB: fake.command, PATH: join(work, "empty") }) {
  const authorization = {
    require: vi.fn(async (_actor: TrustedActor, capability: string) => {
      if (!capabilities.includes(capability)) throw new DomainError("FORBIDDEN", "Not allowed.", 403);
      return { organizationId: "org-1", membershipId: "m-1", role: "owner", capabilities };
    }),
    requireRecent: requireRecentActor,
  } as unknown as AuthorizationService;
  const updates = new UpdateFiles(data, release);
  return new ScheduledTaskService({} as Database, authorization, new HostingSchedule(data, updates, env), updates,
    { record } as unknown as AuditRepository, () => now);
}
const consentOf = async () => {
  const view = await service(owner).workspace(actor);
  if (!view.supported || !view.crontab?.available || !view.crontab.consent) throw new Error("expected an offer");
  return view.crontab.consent;
};

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-scheduled-tasks-"));
  data = join(work, "rotapress-data");
  release = join(work, "rotapress", "releases", "rotapress-0.2.0-0123456789ab-mariadb");
  mkdirSync(data, { recursive: true });
  mkdirSync(release, { recursive: true });
  writeFileSync(join(work, "rotapress", "current.json"), JSON.stringify({ release: "rotapress-0.2.0-0123456789ab-mariadb" }));
  writeFileSync(join(release, "RELEASE.json"), JSON.stringify({ version: "0.2.0" }));
  fake = crontabStandIn(join(work, "fake"), { content: "MAILTO=\"club@example.org\"\n15 3 * * * /usr/local/bin/other-task\n" });
});
afterEach(() => {
  record.mockClear();
  rmSync(work, { recursive: true, force: true });
});

describe("C15 scheduled tasks in Settings → Updates", () => {
  it("offers owners the exact lines for the missing tasks and adds them once, audited", async () => {
    const view = await service(owner).workspace(actor);
    expect(view).toMatchObject({ supported: true, canManage: true, tasks: [
      { id: "jobs", state: "missing", crontab: "missing", command: expect.stringContaining("cron.curl") },
      { id: "update", state: "missing", crontab: "missing", command: expect.stringContaining("update --scheduled --data") },
    ], crontab: { available: true, consent: { tasks: ["jobs", "update"] } } });
    const consent = await consentOf();
    const added = await service(owner).add(actor, consent);
    expect(added.result).toMatchObject({ outcome: "added", added: ["jobs", "update"] });
    expect(fake.read()?.toString()).toMatch(/^MAILTO="club@example\.org"\n15 3 \* \* \* \/usr\/local\/bin\/other-task\n# BEGIN RotaPress/u);
    expect(record).toHaveBeenCalledWith({}, { organizationId: "org-1", actorUserId: "user-1",
      action: "update.scheduled_tasks_added", targetId: "jobs,update" });
    // Added, but not claimed as working: both still wait for their first run.
    expect(added.workspace).toMatchObject({ tasks: [
      { id: "jobs", state: "missing", crontab: "listed", addedAt: now.toISOString() },
      { id: "update", state: "missing", crontab: "listed", addedAt: now.toISOString() },
    ], crontab: { available: true, consent: null } });
    // The same agreement again adds nothing and writes nothing: the crontab changed since it was shown.
    expect((await service(owner).add(actor, consent)).result).toMatchObject({ outcome: "changed" });
    expect(record).toHaveBeenCalledTimes(1);
    expect(fake.read()?.toString().match(/cron\.curl/gu)).toHaveLength(1);
  });

  it("shows administrators whether the tasks run, without commands, crontab or changes", async () => {
    const admin = service(administrator);
    const view = await admin.workspace(actor);
    expect(view).toMatchObject({ canManage: false, crontab: null, tasks: [
      { id: "jobs", state: "missing", command: null, crontab: null, addedAt: null },
      { id: "update", state: "missing", command: null, crontab: null, addedAt: null },
    ] });
    expect(fake.calls()).toEqual([]);
    await expect(admin.add(actor, await consentOf())).rejects.toThrow(DomainError);
    expect(fake.read()?.toString()).not.toContain("RotaPress");
    expect(record).not.toHaveBeenCalled();
  });

  it("reads nothing while both tasks run, and only offers a task that stopped", async () => {
    writeFileSync(join(data, "scheduled-jobs.json"), JSON.stringify({ lastSucceededAt: "2026-11-30T11:57:00.000Z", lastOutcome: "succeeded" }));
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, taskSeenAt: "2026-11-30T11:58:00.000Z" }));
    expect(await service(owner).workspace(actor)).toMatchObject({ crontab: null, tasks: [
      { id: "jobs", state: "ok", command: null }, { id: "update", state: "ok", command: null }] });
    expect(fake.calls()).toEqual([]);
    // The jobs task last ran hours ago and its line is gone: only it is offered.
    writeFileSync(join(data, "scheduled-jobs.json"), JSON.stringify({ lastSucceededAt: "2026-11-30T08:00:00.000Z", lastOutcome: "succeeded" }));
    const view = await service(owner).workspace(actor);
    expect(view).toMatchObject({ tasks: [{ id: "jobs", state: "late" }, { id: "update", state: "ok" }],
      crontab: { consent: { tasks: ["jobs"] } } });
    // An agreement that also names the update task, which runs again meanwhile, adds only the jobs task.
    const both = await (async () => {
      writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1 }));
      return consentOf();
    })();
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, taskSeenAt: "2026-11-30T11:58:00.000Z" }));
    expect((await service(owner).add(actor, both)).result).toMatchObject({ outcome: "added", added: ["jobs"] });
    expect(fake.read()?.toString()).not.toContain("update --scheduled");
  });

  it("never offers or adds a task whose runs fail: its line exists already", async () => {
    // The jobs task runs from a line RotaPress does not recognise (for example /home2/…) and fails.
    writeFileSync(join(data, "scheduled-jobs.json"), JSON.stringify({ lastStartedAt: "2026-11-30T11:55:00.000Z",
      lastFinishedAt: "2026-11-30T11:55:30.000Z", lastOutcome: "failed" }));
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, taskSeenAt: "2026-11-30T11:58:00.000Z" }));
    const view = await service(owner).workspace(actor);
    expect(view).toMatchObject({ tasks: [
      { id: "jobs", state: "failing", crontab: "missing", command: expect.stringContaining("cron.curl") },
      { id: "update", state: "ok", command: null },
    ], crontab: { available: true, lines: [], consent: null } });
    // Even an agreement for the jobs line made while it was missing adds nothing now.
    const before = fake.read()!;
    const stale = consentFor([{ id: "jobs", command: jobsCommand(data) }], before);
    expect((await service(owner).add(actor, stale)).result).toMatchObject({ outcome: "nothing" });
    expect(fake.read()!.equals(before)).toBe(true);
    expect(record).not.toHaveBeenCalled();
  });

  it("explains a host without crontab and keeps the manual commands", async () => {
    const env = { PATH: join(work, "empty") };
    const view = await service(owner, env).workspace(actor);
    expect(view).toMatchObject({ crontab: { available: false,
      reason: "This hosting account does not let RotaPress use crontab, the program behind cPanel's Cron Jobs." },
    tasks: [{ command: expect.stringContaining("cron.curl"), crontab: null }, { command: expect.stringContaining("--scheduled") }] });
    const failed = await service(owner, env).add(actor, { tasks: ["jobs"], fingerprint: "a".repeat(64) });
    expect(failed.result).toMatchObject({ outcome: "unavailable" });
    expect(record).not.toHaveBeenCalled();
    // A refused write is reported and audited; nothing else changes.
    fake.setMode("refuse-write");
    const refused = await service(owner).add(actor, await consentOf());
    expect(refused.result).toMatchObject({ outcome: "failed", message: "Your hosting refused the change, so nothing was added." });
    expect(record).toHaveBeenCalledWith({}, expect.objectContaining({ action: "update.scheduled_tasks_failed", targetId: "jobs,update" }));
    expect(fake.read()?.toString()).not.toContain("RotaPress");
  });

  it("needs a recent sign-in, under the club's option, to add the tasks", async () => {
    const consent = await consentOf();
    const stale = { ...actor, authenticatedAt: new Date(Date.now() - 13 * 60 * 60_000) };
    await expect(service(owner).add(stale, consent)).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
    expect(fake.calls().filter((call) => call.args[0] === "-")).toEqual([]);
    expect(record).not.toHaveBeenCalled();
    // The owner's club-wide "never" choice applies here too; another browser still asks.
    await expect(service(owner).add({ ...stale, recentSignInHours: 0, sessionContextChanged: true }, consent))
      .rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
    expect((await service(owner).add({ ...stale, recentSignInHours: 0 }, consent)).result)
      .toMatchObject({ outcome: "added" });
  });

  it("accepts only the owner's agreement in its exact shape", async () => {
    for (const input of [{}, { tasks: ["jobs"] }, { tasks: ["backup"], fingerprint: "a".repeat(64) },
      { tasks: ["jobs"], fingerprint: "x" }, { tasks: ["jobs"], fingerprint: "a".repeat(64), command: "rm -rf ~" }])
      await expect(service(owner).add(actor, input)).rejects.toThrow();
    expect(fake.calls().filter((call) => call.args[0] === "-")).toEqual([]);
  });

  it("tells the status page that RotaPress added the task, without claiming it runs", () => {
    const added = scheduledTaskStatus(null, now, "2026-11-30T11:57:00.000Z");
    expect(added).toEqual({ status: "attention", summary: "Waiting for the scheduled task's first run. RotaPress added it to Cron Jobs 3 minutes ago.",
      action: "Reload this page after five minutes." });
    expect(scheduledTaskStatus(null, now, "2026-11-30T11:00:00.000Z").action).toContain("check that the RotaPress task is listed");
    expect(scheduledTaskStatus(null, now).action).toContain("add the command shown at the end of the installer");
    expect(scheduledTaskStatus({ lastSucceededAt: "2026-11-30T11:58:00.000Z", lastOutcome: "succeeded" }, now, "2026-11-30T11:57:00.000Z"))
      .toMatchObject({ status: "pass" });
  });
});
