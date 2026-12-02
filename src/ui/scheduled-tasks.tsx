"use client";
import { useId, useState } from "react";
import type { ScheduleWorkspace } from "@/core/installation/ScheduledTaskService";
import type { ScheduleResult } from "@/infrastructure/hosting/hosting_schedule";
import { errorMessage, request, useResource } from "./api";
import { StatusBadge } from "./collection";
import { Icon } from "./icon";
import { Notice } from "./primitives";
import { Disclosure } from "./settings-widgets";
import { ago } from "./time-ago";

/*
 * Settings → Updates: RotaPress's scheduled tasks in the hosting account's Cron
 * Jobs. Shown while a task has not run recently. Owners can let RotaPress add the
 * missing tasks after reading the exact lines, or copy the commands into cPanel.
 * A task counts as set up only once it has run.
 */

type Workspace = Extract<ScheduleWorkspace, { supported: true }>;
type Task = Workspace["tasks"][number];

// Schedules as in scripts/release/crontab.mjs, named as cPanel's Common Settings.
const names: Record<
  Task["id"],
  {
    title: string;
    purpose: string;
    field: string;
    every: string;
    setting: string;
  }
> = {
  jobs: {
    title: "Website jobs",
    purpose: "Sends emails, imports calendars and publishes scheduled pages.",
    field: "Website jobs command",
    every: "every five minutes",
    setting: "Once Per Five Minutes (*/5 * * * *)",
  },
  update: {
    title: "Updates and backups",
    purpose: "Installs new versions and makes the backups you ask for.",
    field: "Update task command",
    every: "every minute",
    setting: "Once Per Minute (* * * * *)",
  },
};

function taskStatus(task: Task, now: number) {
  if (task.state === "ok")
    return `Last ran ${ago(task.lastRunAt ?? new Date(now).toISOString(), now)}.`;
  if (task.state === "late")
    return `Last ran ${ago(task.lastRunAt ?? new Date(now).toISOString(), now)}; it should run ${names[task.id].every}.`;
  if (task.state === "failing")
    return "The last run did not finish. cPanel emails the details to the Cron Email address on its Cron Jobs page.";
  if (task.crontab === "listed")
    return task.addedAt
      ? `Added to Cron Jobs ${ago(task.addedAt, now)}; it has not run yet.`
      : "Listed in Cron Jobs; it has not run yet.";
  if (task.crontab === "other")
    return "Cron Jobs has a different line for this task; it has not run yet.";
  return "Not set up yet.";
}

/** The state in a word; the sentence beside it says what to do. */
function taskBadge(task: Task): {
  text: string;
  tone: "success" | "warning" | "danger" | "neutral";
} {
  if (task.state === "ok") return { text: "Running", tone: "success" };
  if (task.state === "late") return { text: "Late", tone: "warning" };
  if (task.state === "failing")
    return { text: "Not finishing", tone: "danger" };
  return task.crontab === "listed"
    ? { text: "Waiting for first run", tone: "neutral" }
    : { text: "Not set up", tone: "warning" };
}

const together = (tasks: Task[]) =>
  tasks.map((task) => names[task.id].title).join(" and ");

function CommandField({
  label,
  command,
  setting,
}: {
  label: string;
  command: string;
  setting?: string;
}) {
  const [copied, setCopied] = useState(false);
  const hint = useId();
  return (
    <div className="form-stack">
      <label>
        {label}
        <textarea
          aria-describedby={setting ? hint : undefined}
          className="settings-command"
          readOnly
          rows={3}
          value={command}
          onFocus={(event) => event.target.select()}
        />
      </label>
      {setting && (
        <p className="field-help" id={hint}>
          Common setting: {setting}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="button button-outline"
          onClick={() =>
            void navigator.clipboard
              ?.writeText(command)
              .then(() => setCopied(true))
          }
        >
          {copied ? "Copied" : `Copy ${label.toLowerCase()}`}
        </button>
      </div>
    </div>
  );
}

export function ScheduledTasks({ now }: { now: number }) {
  const { data, error, refresh } = useResource<ScheduleWorkspace>(
    "/api/admin/settings/updates/schedule",
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScheduleResult | null>(null);
  const [failure, setFailure] = useState("");
  if (error)
    return (
      <section className="panel form-stack">
        <h2>Scheduled tasks</h2>
        <Notice>{error}</Notice>
      </section>
    );
  if (!data?.supported) return null;
  const attention = data.tasks.filter((task) => task.state !== "ok");
  if (!attention.length) return null;
  const crontab = data.crontab;
  const offer = crontab?.available && crontab.consent ? crontab : null;
  // A failing task runs, so its line exists: never offer to add it again.
  const failing = attention.filter((task) => task.state === "failing");
  const other = attention.filter(
    (task) => task.crontab === "other" && task.state !== "failing",
  );
  const listed = attention.filter(
    (task) => task.state === "missing" && task.crontab === "listed",
  );
  const manual = attention.filter(
    (task) =>
      task.command && task.crontab !== "listed" && task.state !== "failing",
  );
  // The manual steps open when RotaPress cannot add the tasks, or adding them just failed.
  const manualOpen =
    !offer || Boolean(result && !["added", "nothing"].includes(result.outcome));

  async function add(
    consent: NonNullable<NonNullable<typeof offer>["consent"]>,
  ) {
    setBusy(true);
    setFailure("");
    setResult(null);
    try {
      const answer = await request<{ result: ScheduleResult }>(
        "/api/admin/settings/updates/schedule",
        {
          method: "POST",
          body: JSON.stringify(consent),
        },
      );
      setResult(answer.result);
      refresh();
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="panel form-stack"
      aria-labelledby="scheduled-tasks-heading"
    >
      <h2 id="scheduled-tasks-heading">
        {attention.some((task) => task.state === "missing")
          ? "Set up the scheduled tasks"
          : "A scheduled task needs attention"}
      </h2>
      <p>
        {data.tasks.length > 1
          ? "RotaPress needs two tasks in your hosting account's Cron Jobs. They run on their own, separately from the website:"
          : "RotaPress needs a task in your hosting account's Cron Jobs that runs every five minutes, separately from the website:"}
      </p>
      <ul className="settings-task-list">
        {data.tasks.map((task) => {
          const badge = taskBadge(task);
          return (
            <li key={task.id} data-task={task.id} data-state={task.state}>
              <span className="settings-link-icon" aria-hidden="true">
                <Icon name={task.id === "jobs" ? "mail" : "refresh"} />
              </span>
              <div className="feature-row-copy">
                <strong>{names[task.id].title}</strong>
                <p>{names[task.id].purpose}</p>
                <p className="settings-task-status">{taskStatus(task, now)}</p>
              </div>
              <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
            </li>
          );
        })}
      </ul>
      {!data.canManage && (
        <p className="field-help">
          The club&apos;s owner sets up these tasks in the hosting panel.
        </p>
      )}
      {result && (
        <Notice
          kind={
            result.outcome === "added" || result.outcome === "nothing"
              ? "success"
              : "error"
          }
        >
          {result.message}
          {result.outcome === "added"
            ? result.added.length === 1
              ? " This page shows when it has run."
              : " This page shows when they have run."
            : ""}
          {result.detail ? ` Technical details: ${result.detail}` : ""}
        </Notice>
      )}
      {failure && <Notice>{failure}</Notice>}
      {offer?.consent && (
        <div className="form-stack">
          <h3>
            Let RotaPress add {offer.consent.tasks.length > 1 ? "them" : "it"}
          </h3>
          <p>
            RotaPress can add{" "}
            {offer.consent.tasks.length > 1 ? "both tasks" : "the missing task"}{" "}
            to Cron Jobs for you. It appends exactly these lines and changes
            nothing else there:
          </p>
          <pre
            className="settings-command settings-lines"
            aria-label="Lines RotaPress will add"
          >
            {offer.lines.join("\n")}
          </pre>
          <div className="form-actions">
            <button
              type="button"
              className="button button-accent"
              disabled={busy}
              onClick={() => offer.consent && void add(offer.consent)}
            >
              {busy ? "Adding…" : "Add these lines to Cron Jobs"}
            </button>
            <span className="small muted">
              You can see and delete them later in cPanel → Cron Jobs.
            </span>
          </div>
        </div>
      )}
      {crontab && !crontab.available && (
        <Notice kind="info">
          {crontab.reason} Add the {attention.length > 1 ? "tasks" : "task"}{" "}
          yourself in cPanel as shown below.
          {crontab.detail ? ` Technical details: ${crontab.detail}` : ""}
        </Notice>
      )}
      {other.length > 0 && (
        <Notice kind="info">
          Cron Jobs already has a line for {together(other)} that differs from
          RotaPress&apos;s command, for example one added in cPanel. RotaPress
          leaves it as it is. If the task does not run, compare that line with
          the command below in cPanel → Cron Jobs.
        </Notice>
      )}
      {failing.length > 0 && (
        <Notice kind="info">
          {together(failing)} runs from Cron Jobs, but its last run did not
          finish. Adding another line would not fix it.{" "}
          {data.canManage
            ? "In cPanel → Cron Jobs, compare the RotaPress line with the command below, and read the error cPanel emailed to the Cron Email address at the top of that page."
            : "The club's owner can check the line and the error cPanel emailed in the hosting panel."}
        </Notice>
      )}
      {data.canManage &&
        failing.map((task) =>
          task.command ? (
            <CommandField
              key={task.id}
              label={names[task.id].field}
              command={task.command}
            />
          ) : null,
        )}
      {listed.length > 0 && data.canManage && (
        <p className="field-help">
          Cron Jobs lists {together(listed)}. If it has not run ten minutes
          after it was added, check the line in cPanel → Cron Jobs; cPanel
          emails errors to the Cron Email address at the top of that page.
        </p>
      )}
      {data.canManage && manual.length > 0 && (
        <Disclosure
          summary={`Add ${manual.length > 1 ? "them" : "it"} yourself in cPanel`}
          open={manualOpen}
        >
          <ol className="settings-steps">
            <li>In cPanel, open Cron Jobs.</li>
            <li>
              Under Add New Cron Job, choose the common setting shown with the
              command.
            </li>
            <li>
              Paste the command and choose Add New Cron Job
              {manual.length > 1
                ? "; then do the same with the second command"
                : ""}
              .
            </li>
          </ol>
          {manual.map((task) => (
            <CommandField
              key={task.id}
              label={names[task.id].field}
              command={task.command ?? ""}
              setting={names[task.id].setting}
            />
          ))}
          <p className="small muted">
            The commands hold no password. Come back after five minutes.
          </p>
        </Disclosure>
      )}
    </section>
  );
}
