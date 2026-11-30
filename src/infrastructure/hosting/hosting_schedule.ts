import "server-only";
import path from "node:path";
import {
  addToCrontab,
  describeOutcome,
  inspectCrontab,
  jobsCommand,
  readAdded,
} from "../../../scripts/release/crontab.mjs";
import { ScheduledRunLog, type ScheduledRunRecord } from "./scheduled_runs";
import type { UpdateFiles } from "./update_files";

/*
 * The website's side of RotaPress's scheduled tasks on shared Node hosting: the
 * jobs task (curl with the private cron.curl) and the update task. It reads when
 * each last ran, and reads or appends to the hosting account's crontab through
 * scripts/release/crontab.mjs, which runs the `crontab` program with fixed
 * arguments and a minimal environment. Commands are built here from this
 * installation's folders, never from browser input.
 */

export type ScheduledTaskId = "jobs" | "update";
export type ScheduledTask = { id: ScheduledTaskId; command: string };
export type CrontabState = "listed" | "other" | "missing";
export type ScheduleConsent = { tasks: ScheduledTaskId[]; fingerprint: string };
export type CrontabView =
  | {
      available: true;
      states: Partial<Record<ScheduledTaskId, CrontabState>>;
      lines: string[];
      consent: ScheduleConsent | null;
    }
  | { available: false; reason: string; detail: string | null };
export type ScheduleOutcome =
  | "added"
  | "nothing"
  | "changed"
  | "busy"
  | "unavailable"
  | "failed"
  | "unconfirmed";
export type ScheduleResult = {
  outcome: ScheduleOutcome;
  added: ScheduledTaskId[];
  message: string;
  detail: string | null;
};

export class HostingSchedule {
  private readonly directory: string;

  constructor(
    dataDirectory: string,
    private readonly updates: UpdateFiles,
    private readonly env: Record<string, string | undefined> = process.env,
  ) {
    this.directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
  }

  /**
   * This installation's tasks. The update task only from the stable application
   * folder: older layouts move first (Settings → Updates explains how).
   */
  tasks(): ScheduledTask[] {
    const update =
      this.updates.layout() === "stable" ? this.updates.command() : null;
    return [
      { id: "jobs", command: jobsCommand(this.directory) },
      ...(update ? [{ id: "update" as const, command: update }] : []),
    ];
  }

  jobsRun(): Promise<ScheduledRunRecord | null> {
    return new ScheduledRunLog(this.directory).read();
  }

  /** When RotaPress added each task to Cron Jobs (installer or Settings), if it did. */
  added(): Partial<Record<ScheduledTaskId, { addedAt: string }>> {
    return readAdded(this.directory);
  }

  /** The crontab as it concerns these tasks; `only` are those that may be added now. */
  async inspect(only: ScheduledTaskId[]): Promise<CrontabView> {
    const view = await inspectCrontab({
      tasks: this.tasks(),
      only,
      dataDirectory: this.directory,
      env: this.env,
    });
    return view.available
      ? {
          available: true,
          states: view.states as Partial<Record<ScheduledTaskId, CrontabState>>,
          lines: view.lines,
          consent: view.consent as ScheduleConsent | null,
        }
      : { available: false, reason: view.reason, detail: view.detail };
  }

  /** Appends the agreed tasks among `only` that Cron Jobs does not list yet. */
  async add(
    only: ScheduledTaskId[],
    consent: ScheduleConsent,
    now = new Date(),
  ): Promise<ScheduleResult> {
    const result = await addToCrontab({
      tasks: this.tasks(),
      only,
      consent,
      dataDirectory: this.directory,
      by: "settings",
      env: this.env,
      now: now.getTime(),
    });
    return {
      outcome: result.outcome,
      added: (result.added ?? []) as ScheduledTaskId[],
      message: describeOutcome(result),
      detail: result.detail ?? null,
    };
  }
}
