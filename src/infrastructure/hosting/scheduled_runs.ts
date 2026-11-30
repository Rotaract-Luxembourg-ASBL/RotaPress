import "server-only";
import { randomBytes } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { readAdded } from "../../../scripts/release/crontab.mjs";

/*
 * When the cron task of a shared-hosting installation last ran, kept beside the
 * private settings so the installation status page can show whether scheduled
 * work is happening. Times and the outcome only: no job details, keys or data.
 */

const recordSchema = z.object({
  lastStartedAt: z.iso.datetime().optional(),
  lastFinishedAt: z.iso.datetime().optional(),
  lastSucceededAt: z.iso.datetime().optional(),
  lastOutcome: z.enum(["succeeded", "failed"]).optional(),
});
export type ScheduledRunRecord = z.infer<typeof recordSchema>;

export class ScheduledRunLog {
  private readonly directory: string;
  private readonly file: string;

  constructor(dataDirectory: string) {
    this.directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
    this.file = path.join(this.directory, "scheduled-jobs.json");
  }

  /** When RotaPress added the task to Cron Jobs (installer or Settings), if it did. */
  addedAt(): string | null {
    return readAdded(this.directory).jobs?.addedAt ?? null;
  }

  async read(): Promise<ScheduledRunRecord | null> {
    try {
      const parsed = recordSchema.safeParse(JSON.parse(await readFile(this.file, "utf8")));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  started(now = new Date()) {
    return this.update({ lastStartedAt: now.toISOString() });
  }

  finished(outcome: "succeeded" | "failed", now = new Date()) {
    const at = now.toISOString();
    return this.update({
      lastFinishedAt: at,
      lastOutcome: outcome,
      ...(outcome === "succeeded" ? { lastSucceededAt: at } : {}),
    });
  }

  /** Atomic and private (mode 0600), like the installer's settings files. */
  private async update(change: ScheduledRunRecord) {
    const next = { ...((await this.read()) ?? {}), ...change };
    const temporary = `${this.file}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, `${JSON.stringify(next)}\n`, { mode: 0o600, flag: "wx" });
    try {
      await rename(temporary, this.file);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}

export type TaskStatus = {
  status: "pass" | "attention";
  summary: string;
  action?: string;
};

const ago = (milliseconds: number) => {
  const minutes = Math.max(0, Math.round(milliseconds / 60_000));
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
};
const addTask =
  "In cPanel, open Cron Jobs and add the command shown at the end of the installer, " +
  "set to Once Per Five Minutes. It is also saved in rotapress-data/cron-command.txt (open it in File Manager).";

/**
 * Whether the five-minute task is running, for the installation status page.
 * `addedAt`: when RotaPress added the task to Cron Jobs, so the page does not ask
 * for it to be added again; it still counts only once it has run.
 */
export function scheduledTaskStatus(
  record: ScheduledRunRecord | null,
  now: Date,
  addedAt: string | null = null,
): TaskStatus {
  const last = record?.lastSucceededAt ? Date.parse(record.lastSucceededAt) : null;
  if (record?.lastOutcome === "failed")
    return {
      status: "attention",
      summary: `The last run, ${ago(now.getTime() - Date.parse(record.lastFinishedAt ?? record.lastStartedAt ?? now.toISOString()))}, did not finish.`,
      action: "cPanel emails the details to the Cron Email address on the Cron Jobs page. Reload this page after the next run.",
    };
  if (last === null && !record?.lastStartedAt && addedAt) {
    const since = now.getTime() - Date.parse(addedAt);
    return {
      status: "attention",
      summary: `Waiting for the scheduled task's first run. RotaPress added it to Cron Jobs ${ago(since)}.`,
      action:
        since > 15 * 60_000
          ? "In cPanel, open Cron Jobs and check that the RotaPress task is listed with */5 * * * *. cPanel emails errors to the Cron Email address at the top of that page."
          : "Reload this page after five minutes.",
    };
  }
  if (last === null)
    return {
      status: "attention",
      summary: record?.lastStartedAt ? "The scheduled task has started but not finished yet." : "Waiting for the scheduled task's first run.",
      action: record?.lastStartedAt ? "Reload this page in a minute." : `${addTask} Then reload this page after five minutes.`,
    };
  if (now.getTime() - last > 20 * 60_000)
    return {
      status: "attention",
      summary: `The scheduled task last ran ${ago(now.getTime() - last)}; it should run every five minutes.`,
      action: "In cPanel, open Cron Jobs and check that the RotaPress task is still listed with */5 * * * *.",
    };
  return { status: "pass", summary: `The scheduled task last ran ${ago(now.getTime() - last)}.` };
}
