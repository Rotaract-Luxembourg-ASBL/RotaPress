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
  CrontabState,
  CrontabView,
  HostingSchedule,
  ScheduleResult,
  ScheduledTaskId,
} from "../../infrastructure/hosting/hosting_schedule";
import type { UpdateFiles } from "../../infrastructure/hosting/update_files";

/*
 * Settings → Updates: RotaPress's scheduled tasks on shared Node hosting (the
 * website's jobs and the update task). Owners and administrators see whether each
 * task runs. Owners also see the commands and, where the hosting account's crontab
 * can be changed from the website, may add the missing tasks after reviewing the
 * exact lines. A task counts as working only once it has run, never because a
 * line was added.
 */

export type ScheduledTaskState = "ok" | "missing" | "late" | "failing";
export type ScheduleWorkspace =
  | { supported: false }
  | {
      supported: true;
      canManage: boolean;
      tasks: {
        id: ScheduledTaskId;
        state: ScheduledTaskState;
        lastRunAt: string | null;
        /** When RotaPress added the task to Cron Jobs; owners only. */
        addedAt: string | null;
        /** How Cron Jobs lists the task; owners only, while it needs attention. */
        crontab: CrontabState | null;
        command: string | null;
      }[];
      /** What adding would do; owners only, while a task needs attention. */
      crontab: CrontabView | null;
    };

const addInput = z
  .object({
    tasks: z
      .array(z.enum(["jobs", "update"]))
      .min(1)
      .max(2),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  })
  .strict();
const lateAfterMs = 20 * 60_000;

/**
 * Tasks that may be added: not run yet, or stopped running. A task whose runs fail
 * is already in Cron Jobs (it runs), so another line would duplicate it without
 * fixing it; Settings explains that instead.
 */
const addable = (tasks: { id: ScheduledTaskId; state: ScheduledTaskState }[]) =>
  tasks
    .filter((task) => task.state === "missing" || task.state === "late")
    .map((task) => task.id);

export class ScheduledTaskService {
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly schedule: HostingSchedule | null,
    private readonly updates: UpdateFiles | null,
    private readonly audit = new AuditRepository(),
    private readonly now = () => new Date(),
  ) {}

  async workspace(actor: TrustedActor): Promise<ScheduleWorkspace> {
    const scope = await this.authorization.require(actor, "settings.manage");
    if (!this.schedule || !this.updates) return { supported: false };
    const canManage = scope.capabilities.includes("ownership.manage");
    const states = await this.states(this.schedule, this.updates);
    // The crontab and the commands name the hosting account's folders: owners only,
    // and the crontab is read only while a task needs attention.
    const crontab =
      canManage && states.some((task) => task.state !== "ok")
        ? await this.schedule.inspect(addable(states))
        : null;
    const commands = new Map(
      this.schedule.tasks().map((task) => [task.id, task.command]),
    );
    const added = canManage ? this.schedule.added() : {};
    return {
      supported: true,
      canManage,
      tasks: states.map((task) => ({
        ...task,
        addedAt: added[task.id]?.addedAt ?? null,
        crontab: crontab?.available ? (crontab.states[task.id] ?? null) : null,
        command:
          canManage && task.state !== "ok"
            ? (commands.get(task.id) ?? null)
            : null,
      })),
      crontab,
    };
  }

  /**
   * Adds the tasks the owner agreed to (the lines shown with `fingerprint`) that
   * have not run yet or stopped running (never one that runs and fails) and that
   * Cron Jobs does not list yet. Audited whenever the
   * crontab was written to.
   */
  async add(
    actor: TrustedActor,
    input: unknown,
  ): Promise<{ result: ScheduleResult; workspace: ScheduleWorkspace }> {
    const consent = addInput.parse(input);
    const scope = await this.authorization.require(actor, "ownership.manage");
    this.authorization.requireRecent(actor);
    if (!this.schedule || !this.updates)
      throw new DomainError(
        "SCHEDULE_UNAVAILABLE",
        "This installation's scheduled tasks are managed by its hosting, not from Settings.",
        404,
      );
    const result = await this.schedule.add(
      addable(await this.states(this.schedule, this.updates)),
      consent,
      this.now(),
    );
    if (["added", "failed", "unconfirmed"].includes(result.outcome))
      await this.audit.record(this.db, {
        organizationId: scope.organizationId,
        actorUserId: actor.userId,
        action:
          result.outcome === "added"
            ? "update.scheduled_tasks_added"
            : "update.scheduled_tasks_failed",
        targetId: (result.outcome === "added"
          ? result.added
          : consent.tasks
        ).join(","),
      });
    return { result, workspace: await this.workspace(actor) };
  }

  /** Whether each task ran recently: the jobs task's log and the updater's status. */
  private async states(schedule: HostingSchedule, updates: UpdateFiles) {
    const [jobs, status] = await Promise.all([
      schedule.jobsRun(),
      updates.status(),
    ]);
    const now = this.now().getTime();
    const age = (at: string | undefined) => (at ? now - Date.parse(at) : null);
    return schedule.tasks().map(({ id }) => {
      if (id === "jobs") {
        if (jobs?.lastOutcome === "failed")
          return {
            id,
            state: "failing" as const,
            lastRunAt: jobs.lastFinishedAt ?? jobs.lastStartedAt ?? null,
          };
        const since = age(jobs?.lastSucceededAt);
        return {
          id,
          state:
            since === null
              ? ("missing" as const)
              : since > lateAfterMs
                ? ("late" as const)
                : ("ok" as const),
          lastRunAt: jobs?.lastSucceededAt ?? null,
        };
      }
      const since = age(status?.taskSeenAt);
      return {
        id,
        state:
          since === null
            ? ("missing" as const)
            : since > lateAfterMs
              ? ("late" as const)
              : ("ok" as const),
        lastRunAt: status?.taskSeenAt ?? null,
      };
    });
  }
}
