"use client";
import { useEffect, useState } from "react";
import type { UpdateWorkspace } from "@/core/installation/UpdateService";
import { errorMessage, request } from "./api";
import { Loading, Notice } from "./primitives";

type Workspace = Extract<UpdateWorkspace, { supported: true }>;

const steps: Record<string, string> = {
  check: "Checking the website",
  download: "Downloading",
  unpack: "Unpacking",
  activate: "Backing up and updating the database",
  restart: "Restarting and checking the website",
  migrate: "Updating the database",
};
const results: Record<string, string> = {
  updated: "Updated",
  "database-updated": "Database update finished",
  "rolled-back": "Went back to the previous version",
  failed: "Not updated",
  stopped: "The update did not finish",
  unhealthy: "The website did not answer after the update",
  recovered: "The website works again",
};
const emailed: Record<string, string> = {
  sent: " The owner was emailed.",
  failed: " The email to the owner could not be sent.",
  skipped: "",
};

export function ago(iso: string, now: number) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
}

function Summary({ data }: { data: Workspace }) {
  if (data.running)
    return (
      <p className="settings-row">
        <strong>
          Updating to {data.running.version}:{" "}
          {steps[data.running.step] ?? "Working"}…
        </strong>
        <span className="status-badge status-pending">In progress</span>
      </p>
    );
  if (data.available)
    return (
      <p className="settings-row">
        <strong>RotaPress {data.available.version} is available.</strong>
        <span className="status-badge status-pending">Update available</span>
      </p>
    );
  // A check that found a version which is no longer available found the one
  // installed since (earlier updaters left that check as "available").
  if (data.lastCheck?.outcome === "current" || data.lastCheck?.outcome === "available")
    return (
      <p className="settings-row">
        <strong>RotaPress is up to date.</strong>
        <span className="status-badge status-approved">Up to date</span>
      </p>
    );
  if (data.lastCheck)
    return (
      <p className="settings-row">
        <strong>RotaPress could not check for updates.</strong>
        <span className="status-badge status-pending">Needs attention</span>
      </p>
    );
  return (
    <p className="settings-row">
      <strong>RotaPress has not checked for updates yet.</strong>
      <span className="status-badge">Not checked</span>
    </p>
  );
}

function TaskSetup({ data, now }: { data: Workspace; now: number }) {
  const [copied, setCopied] = useState(false);
  if (data.layout === "single")
    return (
      <section className="panel form-stack">
        <h2>Move to automatic updates</h2>
        <p>
          This website runs from a release folder chosen in Setup Node.js App.
          Automatic updates need the RotaPress application folder, which never
          changes when RotaPress updates. Follow “Move to automatic updates” in
          the automatic updates guide once; it takes a few minutes in File Manager
          and Setup Node.js App.
        </p>
      </section>
    );
  if (data.task.state === "ok") return null;
  return (
    <section className="panel form-stack">
      <h2>
        {data.task.state === "missing"
          ? "Add the update task"
          : "The update task has stopped"}
      </h2>
      <p>
        {data.task.state === "missing"
          ? "Updates run from a scheduled task, separate from the website, so the website never holds the database account that can change tables. Add it once in cPanel:"
          : `The update task last ran ${ago(data.task.lastRunAt ?? new Date(now).toISOString(), now)}; it should run every five minutes. In cPanel, check that it is still listed:`}
      </p>
      {data.task.command ? (
        <>
          <ol>
            <li>Open Cron Jobs.</li>
            <li>
              Under Add New Cron Job, choose Once Per Five Minutes (*/5 * * *
              *).
            </li>
            <li>Paste this command and choose Add New Cron Job.</li>
          </ol>
          <label>
            Update task command
            <textarea
              className="settings-command"
              readOnly
              rows={3}
              value={data.task.command}
              onFocus={(event) => event.target.select()}
            />
          </label>
          <div className="form-actions">
            <button
              type="button"
              className="button"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(data.task.command ?? "")
                  .then(() => setCopied(true))
              }
            >
              {copied ? "Copied" : "Copy command"}
            </button>
            <span className="small muted">
              The command holds no password. Come back after five minutes.
            </span>
          </div>
        </>
      ) : (
        <p className="field-help">
          {data.canManage
            ? "Follow “Add the update task” in the automatic updates guide for the command."
            : "The club's owner adds this task in the hosting panel."}
        </p>
      )}
    </section>
  );
}

/** Moves at once; returns to the saved choice when saving fails. */
function AutomaticSwitch({
  saved,
  disabled,
  save,
}: {
  saved: boolean;
  disabled: boolean;
  save: (automatic: boolean) => Promise<boolean>;
}) {
  const [checked, setChecked] = useState(saved);
  return (
    <label className="settings-check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.checked;
          setChecked(next);
          void save(next).then((ok) => {
            if (!ok) setChecked(!next);
          });
        }}
      />
      Install new versions automatically
    </label>
  );
}

export function UpdateSettings({
  data,
  error: loadError,
  refresh,
}: {
  data: Workspace | undefined;
  error: string | undefined;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const working = Boolean(data?.running || data?.pending);
  useEffect(() => {
    // While an update is requested or running, show its progress.
    const timer = window.setInterval(
      () => {
        setNow(Date.now());
        if (working) refresh();
      },
      working ? 15_000 : 60_000,
    );
    return () => window.clearInterval(timer);
  }, [working, refresh]);
  async function send(method: "POST" | "PATCH", body: object, done: string) {
    let saved = false;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request("/api/admin/settings/updates", {
        method,
        body: JSON.stringify(body),
      });
      setMessage(done);
      saved = true;
      refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
    return saved;
  }
  if (loadError) return <Notice>{loadError}</Notice>;
  if (!data) return <Loading />;
  const action = data.available ? "update" : "check";
  return (
    <section className="form-stack">
      <div className="panel form-stack">
        <p className="eyebrow">Updates</p>
        <h2>Keep RotaPress up to date</h2>
        <Summary data={data} />
        <dl className="settings-facts">
          <div>
            <dt>Installed version</dt>
            <dd>RotaPress {data.version}</dd>
          </div>
          <div>
            <dt>Last check</dt>
            <dd>
              {data.lastCheck
                ? `${ago(data.lastCheck.at, now)}: ${data.lastCheck.message}`
                : "Not yet. The update task checks every six hours."}
            </dd>
          </div>
          {data.lastResult && (
            <div>
              <dt>Last update</dt>
              <dd>
                <strong>{results[data.lastResult.kind] ?? "Update"}</strong>,{" "}
                {ago(data.lastResult.at, now)}. {data.lastResult.message}
                {emailed[data.lastResult.notified]}
              </dd>
            </div>
          )}
          {data.available?.notesUrl && (
            <div>
              <dt>What changes</dt>
              <dd>
                <a href={data.available.notesUrl} rel="noreferrer" target="_blank">
                  Release notes for {data.available.version}
                </a>
              </dd>
            </div>
          )}
        </dl>
        {data.signing === false && (
          <Notice kind="info">
            This version of RotaPress has no update signing key yet. Automatic
            updates start with a release that includes one.
          </Notice>
        )}
        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}
        {data.canManage ? (
          <div className="form-actions">
            <button
              type="button"
              className="button button-accent"
              disabled={busy || working || data.layout === "single"}
              onClick={() =>
                void send(
                  "POST",
                  { action },
                  action === "update"
                    ? "Update requested. The update task starts it within five minutes; you can leave this page."
                    : "Check requested. The result appears here within five minutes.",
                )
              }
            >
              {action === "update"
                ? `Update to ${data.available?.version} now`
                : "Check for updates"}
            </button>
            <span className="small muted" role="status">
              {data.running
                ? "An update is running. This page shows its progress."
                : data.pending
                  ? `Requested ${ago(data.pending.requestedAt, now)}. The update task starts within five minutes.`
                  : data.layout === "single"
                    ? "Available after the move to the application folder."
                    : "Your website keeps working while RotaPress downloads and checks the update."}
            </span>
          </div>
        ) : (
          <p className="field-help">
            Only the club&apos;s owner can start updates or change automatic
            updates.
          </p>
        )}
      </div>
      <div className="panel form-stack">
        <h2>Automatic updates</h2>
        <AutomaticSwitch
          key={String(data.automatic)}
          saved={data.automatic}
          disabled={!data.canManage || busy}
          save={(automatic) =>
            send(
              "PATCH",
              { automatic },
              automatic
                ? "Automatic updates are on."
                : "Automatic updates are off. RotaPress still checks and shows new versions here.",
            )
          }
        />
        <p className="field-help">
          RotaPress checks for a new version every six hours. Before installing,
          it backs up the database, uploaded files and keys; afterwards it checks
          that the website answers. If the new version does not start and the
          database was not changed, it goes back to the current version. The
          owner receives an email after every update or problem.
        </p>
      </div>
      <TaskSetup data={data} now={now} />
    </section>
  );
}
