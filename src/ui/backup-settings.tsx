"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { BackupWorkspace } from "@/core/installation/BackupService";
import { errorMessage, request } from "./api";
import { Loading, Notice } from "./primitives";
import { ago } from "./update-settings";

type Workspace = Extract<BackupWorkspace, { supported: true }>;

const steps: Record<string, string> = {
  check: "Checking the free disk space",
  database: "Saving the database",
  uploads: "Copying uploaded files",
  settings: "Saving the keys",
};
const kinds: Record<string, string> = {
  owner: "Back up now",
  update: "Before an update",
  other: "Made in Terminal or SSH",
};
const reauthentication = `/sign-in?next=${encodeURIComponent("/admin/settings?tab=backups")}&reauth=1`;

function size(bytes: number) {
  const megabytes = bytes / 1024 ** 2;
  if (megabytes < 1) return "Less than 1 MB";
  if (megabytes < 1024) return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
  return `${(megabytes / 1024).toFixed(1)} GB`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

function Summary({ data }: { data: Workspace }) {
  const [text, badge, tone] = data.running
    ? [`Backing up: ${steps[data.running.step] ?? "Working"}…`, "In progress", "status-pending"]
    : data.pending
      ? ["A backup is requested.", "Waiting", "status-pending"]
      : data.lastResult?.outcome === "failed"
        ? ["The last backup did not finish.", "Needs attention", "status-pending"]
        : data.backups[0]
          ? [`Last backup: ${when(data.backups[0].createdAt)}.`, "Backed up", "status-approved"]
          : ["There is no backup yet.", "Not backed up", ""];
  return (
    <p className="settings-row">
      <strong>{text}</strong>
      <span className={`status-badge ${tone}`}>{badge}</span>
    </p>
  );
}

function TaskNotice({ data, now, openUpdates }: { data: Workspace; now: number; openUpdates: () => void }) {
  if (data.task.state === "ok") return null;
  return (
    <Notice kind="info">
      {data.task.state === "missing"
        ? "Backups are made by the update task, a scheduled task that runs every five minutes. It is not set up yet."
        : `The update task last ran ${ago(data.task.lastRunAt ?? new Date(now).toISOString(), now)}; a requested backup waits until it runs again.`}{" "}
      {data.canManage ? (
        <button type="button" className="inline-button" onClick={openUpdates}>
          {data.task.state === "missing" ? "Add it in Updates" : "Check it in Updates"}
        </button>
      ) : (
        "The club's owner sets it up in the hosting panel."
      )}
    </Notice>
  );
}

function BackupList({ data }: { data: Workspace }) {
  if (!data.backups.length)
    return <p className="field-help">No backups yet. {data.canManage ? "Choose Back up now to make the first one." : ""}</p>;
  return (
    <ul className="backup-list">
      {data.backups.map((backup) => (
        <li key={`${backup.createdAt}-${backup.kind}`}>
          <div className="backup-list-details">
            <p className="settings-row">
              <strong>{when(backup.createdAt)}</strong>
              <span className="status-badge">{kinds[backup.kind]}</span>
            </p>
            <span>
              {size(backup.bytes)}: the database ({plural(backup.tables, "table")},{" "}
              {plural(backup.rows, "record")}) and {plural(backup.uploads, "uploaded file")}
              {backup.version ? `, from RotaPress ${backup.version}` : ""}
            </span>
          </div>
          {backup.id && data.canDownload && (
            <a
              className="button"
              href={`/api/admin/settings/backup/${backup.id}`}
              download
              aria-label={`Download the backup from ${when(backup.createdAt)}`}
            >
              Download
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

export function BackupSettings({
  data,
  error: loadError,
  refresh,
  openUpdates,
}: {
  data: Workspace | undefined;
  error: string | undefined;
  refresh: () => void;
  openUpdates: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const working = Boolean(data?.running || data?.pending);
  useEffect(() => {
    // While a backup is requested or running, show its progress.
    const timer = window.setInterval(
      () => {
        setNow(Date.now());
        if (working) refresh();
      },
      working ? 15_000 : 60_000,
    );
    return () => window.clearInterval(timer);
  }, [working, refresh]);
  async function backUp() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request("/api/admin/settings/backup", { method: "POST", body: "{}" });
      setMessage("Backup requested. The update task makes it within five minutes; you can leave this page.");
      refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (loadError) return <Notice>{loadError}</Notice>;
  if (!data) return <Loading />;
  const result = data.lastResult;
  return (
    <section className="form-stack">
      <div className="panel form-stack">
        <p className="eyebrow">Backups</p>
        <h2>Back up your club&apos;s website</h2>
        <Summary data={data} />
        <dl className="settings-facts">
          <div>
            <dt>Last result</dt>
            <dd>
              {result ? `${result.outcome === "created" ? "Backed up" : "Not backed up"}, ${ago(result.at, now)}. ${result.message}` : "No backup has been requested here yet."}
            </dd>
          </div>
          <div>
            <dt>What a backup holds</dt>
            <dd>
              The database (pages, members, events, form responses and settings), every uploaded file and the
              website&apos;s keys, all from the same moment.
            </dd>
          </div>
        </dl>
        <TaskNotice data={data} now={now} openUpdates={openUpdates} />
        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}
        {data.canManage ? (
          <div className="form-actions">
            <button
              type="button"
              className="button button-accent"
              disabled={busy || working || data.task.state === "missing"}
              onClick={() => void backUp()}
            >
              Back up now
            </button>
            <span className="small muted" role="status">
              {data.running
                ? "A backup is running. This page shows its progress."
                : data.pending
                  ? `Requested ${ago(data.pending.requestedAt, now)}. The update task starts it within five minutes.`
                  : data.task.state === "missing"
                    ? "Available once the update task runs."
                    : "Your website keeps working while RotaPress backs up."}
            </span>
          </div>
        ) : (
          <p className="field-help">Only the club&apos;s owner can make or download backups.</p>
        )}
      </div>
      <div className="panel form-stack">
        <h2>Saved backups</h2>
        {data.canManage && !data.canDownload && data.backups.length > 0 && (
          <Notice kind="info">
            Backups hold your members&apos; personal data and the website&apos;s keys, so downloading needs a
            recent sign-in. <Link href={reauthentication}>Confirm your identity</Link> to download.
          </Notice>
        )}
        <BackupList data={data} />
        <p className="field-help">
          RotaPress keeps up to {data.limit} backups in rotapress-data/backups. When there are more, it deletes the
          oldest ones taken before updates; it never deletes backups made with Back up now or in Terminal. To remove
          one, delete its folder in cPanel File Manager.
        </p>
        {data.canManage && (
          <p className="field-help">
            A download is a .tar.gz file with the database, the uploaded files and the website&apos;s keys (sign-in,
            stored service passwords, email sender and scheduled tasks), because restoring needs them. It never
            contains the database passwords. Keep it private: anyone with the file can read your club&apos;s data.
            Restoring needs Terminal, SSH or your hosting support (see “Restore” in the shared-hosting guide).
          </p>
        )}
      </div>
    </section>
  );
}
