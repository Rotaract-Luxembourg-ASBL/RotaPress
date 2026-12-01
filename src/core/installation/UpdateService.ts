import "server-only";
import { z } from "zod";
import { AuditRepository } from "../audit/AuditRepository";
import {
  AuthorizationService,
  DomainError,
  type TrustedActor,
} from "../authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import type {
  UpdateFiles,
  UpdateRequest,
  UpdateStatus,
} from "../../infrastructure/hosting/update_files";

/*
 * Settings → Updates on shared Node hosting. Owners and administrators see the
 * version, any available update and the last result; only owners request an
 * update or switch automatic updates. The website records the choice; the
 * scheduled task's updater, outside this process, performs it.
 */

export type UpdateWorkspace =
  | { supported: false }
  | {
      supported: true;
      canManage: boolean;
      version: string;
      automatic: boolean;
      layout: "stable" | "single";
      /** The update task; Settings → Updates shows both scheduled tasks (ScheduledTaskService). */
      task: {
        state: "ok" | "missing" | "late";
        lastRunAt: string | null;
      };
      signing: boolean | null;
      lastCheck: NonNullable<UpdateStatus["lastCheck"]> | null;
      available: NonNullable<UpdateStatus["available"]> | null;
      running: NonNullable<UpdateStatus["running"]> | null;
      pending: UpdateRequest | null;
      lastResult: NonNullable<UpdateStatus["lastResult"]> | null;
      /** The last move of email settings from rotapress.env into the database. */
      emailSettings: NonNullable<UpdateStatus["emailSettings"]> | null;
    };

const requestInput = z.object({ action: z.enum(["update", "check"]) }).strict();
const configureInput = z.object({ automatic: z.boolean() }).strict();
const lateAfterMs = 20 * 60_000;

export class UpdateService {
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly files: UpdateFiles | null,
    private readonly audit = new AuditRepository(),
    private readonly now = () => new Date(),
  ) {}

  async workspace(actor: TrustedActor): Promise<UpdateWorkspace> {
    const scope = await this.authorization.require(actor, "settings.manage");
    if (!this.files) return { supported: false };
    const canManage = scope.capabilities.includes("ownership.manage");
    const [status, automatic, pending] = await Promise.all([
      this.files.status(),
      this.files.automatic(),
      this.files.pendingRequest(),
    ]);
    const seen = status?.taskSeenAt ? Date.parse(status.taskSeenAt) : null;
    const state =
      seen === null ? "missing" : this.now().getTime() - seen > lateAfterMs ? "late" : "ok";
    return {
      supported: true,
      canManage,
      version: this.files.version(),
      automatic,
      layout: this.files.layout(),
      task: { state, lastRunAt: status?.taskSeenAt ?? null },
      signing: status?.signing ?? null,
      lastCheck: status?.lastCheck ?? null,
      available: status?.available ?? null,
      running: status?.running ?? null,
      pending,
      lastResult: status?.lastResult ?? null,
      emailSettings: status?.emailSettings ?? null,
    };
  }

  /** "update" installs an available update now; "check" only looks for one. */
  async request(actor: TrustedActor, input: unknown) {
    const { action } = requestInput.parse(input);
    const scope = await this.authorization.require(actor, "ownership.manage");
    const files = this.available();
    await files.request(action, actor.userId, this.now());
    await this.audit.record(this.db, {
      organizationId: scope.organizationId,
      actorUserId: actor.userId,
      action: action === "update" ? "update.install_requested" : "update.check_requested",
    });
    return this.workspace(actor);
  }

  async configure(actor: TrustedActor, input: unknown) {
    const { automatic } = configureInput.parse(input);
    const scope = await this.authorization.require(actor, "ownership.manage");
    const files = this.available();
    await files.setAutomatic(automatic, actor.userId, this.now());
    await this.audit.record(this.db, {
      organizationId: scope.organizationId,
      actorUserId: actor.userId,
      action: automatic ? "update.automatic_enabled" : "update.automatic_disabled",
    });
    return this.workspace(actor);
  }

  private available(): UpdateFiles {
    if (!this.files)
      throw new DomainError(
        "UPDATES_UNAVAILABLE",
        "This installation is updated by its hosting, not from Settings.",
        404,
      );
    return this.files;
  }
}
