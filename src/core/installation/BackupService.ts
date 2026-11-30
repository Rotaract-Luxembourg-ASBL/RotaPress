import "server-only";
import type { Readable } from "node:stream";
import { z } from "zod";
import { AuditRepository } from "../audit/AuditRepository";
import {
  AuthorizationService,
  DomainError,
  requireRecentActor,
  type TrustedActor,
} from "../authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import {
  backupLimit,
  type BackupFiles,
  type BackupStatus,
  type BackupSummary,
} from "../../infrastructure/hosting/backup_files";
import type { UpdateFiles } from "../../infrastructure/hosting/update_files";

/*
 * Settings → Backups on shared Node hosting. Owners ask for a backup and download
 * finished ones; administrators see the status and the list. The website records
 * the request; the scheduled task makes the backup outside this process. A
 * download holds the club's data and keys, so it needs the owner's current
 * session, signed in within the sensitive-change window, and is audited.
 */

export type BackupWorkspace =
  | { supported: false }
  | {
      supported: true;
      canManage: boolean;
      /** Whether the owner's sign-in is recent enough to download now. */
      canDownload: boolean;
      task: { state: "ok" | "missing" | "late"; lastRunAt: string | null };
      running: NonNullable<BackupStatus["running"]> | null;
      pending: { requestedAt: string } | null;
      /** A request the task did not take within a day; it drops such requests. */
      expiredRequest: { requestedAt: string } | null;
      lastResult: NonNullable<BackupStatus["lastResult"]> | null;
      backups: (Omit<BackupSummary, "id"> & { id: string | null })[];
      limit: number;
    };

export type BackupDownload = { filename: string; stream: Readable };
/** Whether a download can start now, checked before the browser asks for the file. */
export type BackupDownloadCheck = { ready: true } | { ready: false; reason: "sign-in" | "missing" };

const requestInput = z.object({}).strict();
const lateAfterMs = 20 * 60_000;

export class BackupService {
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly files: BackupFiles | null,
    private readonly updates: UpdateFiles | null,
    private readonly audit = new AuditRepository(),
    private readonly now = () => new Date(),
  ) {}

  async workspace(actor: TrustedActor): Promise<BackupWorkspace> {
    const scope = await this.authorization.require(actor, "settings.manage");
    if (!this.files) return { supported: false };
    const canManage = scope.capabilities.includes("ownership.manage");
    const [status, pending, updateStatus] = await Promise.all([
      this.files.status(),
      this.files.pendingRequest(this.now()),
      this.updates?.status() ?? null,
    ]);
    // The backup task is the update task's second step: the same cron line.
    const seen = updateStatus?.taskSeenAt ? Date.parse(updateStatus.taskSeenAt) : null;
    return {
      supported: true,
      canManage,
      canDownload: canManage && recent(actor),
      task: {
        state: seen === null ? "missing" : this.now().getTime() - seen > lateAfterMs ? "late" : "ok",
        lastRunAt: updateStatus?.taskSeenAt ?? null,
      },
      running: status?.running ?? null,
      pending: pending && !pending.expired ? { requestedAt: pending.requestedAt } : null,
      expiredRequest: pending?.expired ? { requestedAt: pending.requestedAt } : null,
      lastResult: status?.lastResult ?? null,
      // Download addresses are for owners only.
      backups: this.files.list().map((backup) => ({ ...backup, id: canManage ? backup.id : null })),
      limit: backupLimit,
    };
  }

  async request(actor: TrustedActor, input: unknown) {
    requestInput.parse(input);
    const scope = await this.authorization.require(actor, "ownership.manage");
    const files = this.available();
    const current = await this.workspace(actor);
    if (current.supported && (current.pending || current.running))
      throw new DomainError("BACKUP_PENDING", "A backup is already requested. It appears in the list when it is finished.", 409);
    if (current.supported && current.task.state === "missing")
      throw new DomainError(
        "BACKUP_TASK_MISSING",
        "Backups are made by the update task, which is not set up yet. Add it under Settings → Updates first.",
        409,
      );
    await files.request(actor.userId, this.now());
    await this.audit.record(this.db, {
      organizationId: scope.organizationId,
      actorUserId: actor.userId,
      action: "backup.requested",
    });
    return this.workspace(actor);
  }

  /** Lets the page explain a refused download instead of the browser saving an error. */
  async downloadCheck(actor: TrustedActor, id: string): Promise<BackupDownloadCheck> {
    await this.authorization.require(actor, "ownership.manage");
    const files = this.available();
    if (!recent(actor)) return { ready: false, reason: "sign-in" };
    return files.has(id) ? { ready: true } : { ready: false, reason: "missing" };
  }

  /** Opens a finished backup for download; the identifier comes from the owner's list. */
  async download(actor: TrustedActor, id: string): Promise<BackupDownload> {
    const scope = await this.authorization.require(actor, "ownership.manage");
    requireRecentActor(actor);
    const opened = await this.available().open(id);
    if (!opened) throw new DomainError("BACKUP_NOT_FOUND", "This backup no longer exists. Reload Settings → Backups.", 404);
    try {
      await this.audit.record(this.db, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action: "backup.downloaded",
        targetId: opened.createdAt,
      });
    } catch (error) {
      opened.stream.destroy();
      throw error;
    }
    return { filename: opened.filename, stream: opened.stream };
  }

  private available(): BackupFiles {
    if (!this.files)
      throw new DomainError(
        "BACKUPS_UNAVAILABLE",
        "This installation is backed up by its hosting, not from Settings.",
        404,
      );
    return this.files;
  }
}

function recent(actor: TrustedActor) {
  try {
    requireRecentActor(actor);
    return true;
  } catch {
    return false;
  }
}
