"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type { BackupDownloadCheck, BackupWorkspace } from "@/core/installation/BackupService";
import { errorMessage, request } from "./api";
import { StatusBadge } from "./collection";
import { Icon } from "./icon";
import { Loading, Notice } from "./primitives";
import {
  CheckList,
  Disclosure,
  FactTiles,
  ProgressSteps,
  StatusHeader,
} from "./settings-widgets";
import { ago } from "./update-settings";

type Workspace = Extract<BackupWorkspace, { supported: true }>;

const steps: Record<string, string> = {
  check: "Checking the free disk space",
  database: "Saving the database",
  uploads: "Copying uploaded files",
  settings: "Saving the keys",
};
const stepOrder = ["check", "database", "uploads", "settings"];
const stepNames = ["Check space", "Save database", "Copy files", "Save keys"];
const kinds: Record<string, string> = {
  owner: "Manual backup",
  update: "Before an update",
  other: "Made in Terminal",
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

/** Whether the website is backed up, and the button that backs it up. */
function Status({ data, now, children }: { data: Workspace; now: number; children: ReactNode }) {
  if (data.running)
    return (
      <StatusHeader
        live
        tone="neutral"
        working
        title="Backing up your website"
        detail={`${steps[data.running.step] ?? "Working"}… Your website keeps working. You can leave this page.`}
        badge="In progress"
        badgeTone="warning"
      />
    );
  if (data.pending)
    return (
      <StatusHeader
        live
        tone="neutral"
        working
        title="A backup is requested."
        detail={`Requested ${ago(data.pending.requestedAt, now)}. The update task starts it within five minutes.`}
        badge="Waiting"
        badgeTone="warning"
      >
        {children}
      </StatusHeader>
    );
  if (data.lastResult?.outcome === "failed")
    return (
      <StatusHeader
        tone="warning"
        title="The last backup did not finish."
        detail={`${data.lastResult.message} Tried ${ago(data.lastResult.at, now)}.`}
        badge="Needs attention"
      >
        {children}
      </StatusHeader>
    );
  if (data.backups[0])
    return (
      <StatusHeader
        tone="success"
        title="Your website is backed up."
        detail={`Last backup: ${when(data.backups[0].createdAt)}. Your website keeps working while RotaPress backs up.`}
        badge="Backed up"
      >
        {children}
      </StatusHeader>
    );
  return (
    <StatusHeader
      tone="neutral"
      icon="archive"
      title="There is no backup yet."
      detail="A backup saves your pages, members, events, form responses and uploaded files."
      badge="Not backed up"
    >
      {children}
    </StatusHeader>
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

function BackupList({ data, onDownload }: { data: Workspace; onDownload: (id: string) => void }) {
  if (!data.backups.length)
    return <p className="field-help">No backups yet. {data.canManage ? "Choose Back up now to make the first one." : ""}</p>;
  return (
    <ul className="backup-list">
      {data.backups.map((backup) => (
        <li key={`${backup.createdAt}-${backup.kind}`}>
          <span className="backup-list-icon" aria-hidden="true">
            <Icon name="archive" />
          </span>
          <div className="backup-list-details">
            <p className="settings-row">
              <strong>{when(backup.createdAt)}</strong>
              <StatusBadge>{kinds[backup.kind]}</StatusBadge>
            </p>
            <ul className="backup-list-facts" aria-label="What this backup holds">
              <li>{size(backup.bytes)}</li>
              <li>
                {plural(backup.tables, "table")}, {plural(backup.rows, "record")}
              </li>
              <li>{plural(backup.uploads, "uploaded file")}</li>
              {backup.version && <li>RotaPress {backup.version}</li>}
            </ul>
          </div>
          {backup.id && data.canDownload && (
            <a
              className="button button-outline"
              href={`/api/admin/settings/backup/${backup.id}`}
              download
              aria-label={`Download the backup from ${when(backup.createdAt)}`}
              onClick={(event) => {
                // Checked first, so a refusal is explained here instead of saved as a file.
                event.preventDefault();
                onDownload(backup.id!);
              }}
            >
              <Icon name="download" width="16" height="16" />
              Download
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Background on keeping, downloading and restoring, closed until asked for. */
function BackupHelp({ data }: { data: Workspace }) {
  return (
    <>
      <Disclosure summary="How long backups are kept">
        <CheckList
          items={[
            `RotaPress keeps up to ${data.limit} backups in the folder rotapress-data/backups.`,
            "When there are more, it deletes the oldest ones taken before updates. It keeps the newest of those and any that a stopped update still needs.",
            "It never deletes backups made with Back up now or in Terminal.",
            "To remove a backup yourself, delete its folder in cPanel File Manager.",
          ]}
        />
      </Disclosure>
      {data.canManage && (
        <>
          <Disclosure summary="What is in a download">
            <p>
              A download is one .tar.gz file. Keep it private: anyone with the file can read your club&apos;s data.
            </p>
            <CheckList
              items={[
                "The database and every uploaded file.",
                "Three keys a restored website cannot work without: the sign-in secret, the key for stored service passwords and the email sender's password.",
                "Left out: everyone's sign-in sessions and codes, connection tokens, the installer account and the database passwords.",
              ]}
            />
          </Disclosure>
          <Disclosure summary="If a download is lost or shared by mistake">
            <ol className="settings-steps">
              <li>
                Change the email sender&apos;s password with your email provider, then enter the new one under Settings
                → Email sending.
              </li>
              <li>Reconnect your apps and AI assistants under Settings → Connect other apps.</li>
              <li>Ask your hosting support to replace the sign-in secret.</li>
            </ol>
          </Disclosure>
          <Disclosure summary="Restoring a backup">
            <p>
              Restoring needs Terminal, SSH or your hosting support. See “Restore” in the shared-hosting guide.
            </p>
          </Disclosure>
        </>
      )}
    </>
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
  const [downloadProblem, setDownloadProblem] = useState<"sign-in" | "missing" | null>(null);
  const [downloadError, setDownloadError] = useState("");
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
  async function download(id: string) {
    setDownloadProblem(null);
    setDownloadError("");
    const address = `/api/admin/settings/backup/${id}`;
    try {
      const check = await request<BackupDownloadCheck>(`${address}?check=1`);
      if (!check.ready) {
        setDownloadProblem(check.reason);
        if (check.reason === "missing") refresh();
        return;
      }
      const link = document.createElement("a");
      link.href = address;
      link.download = "";
      document.body.append(link);
      link.click();
      link.remove();
    } catch (cause) {
      setDownloadError(errorMessage(cause));
    }
  }
  if (loadError) return <Notice>{loadError}</Notice>;
  if (!data) return <Loading />;
  const result = data.lastResult;
  const step = data.running ? stepOrder.indexOf(data.running.step) : -1;
  const newest = data.backups[0];
  return (
    <section className="form-stack">
      <Status data={data} now={now}>
        {data.canManage && (
          <button
            type="button"
            className="button button-accent"
            disabled={busy || working || data.task.state === "missing"}
            onClick={() => void backUp()}
          >
            Back up now
          </button>
        )}
      </Status>
      {step >= 0 && (
        <div className="panel">
          <ProgressSteps label="Backup progress" steps={stepNames} current={step} />
        </div>
      )}
      <TaskNotice data={data} now={now} openUpdates={openUpdates} />
      {data.expiredRequest && (
        <Notice kind="info">
          The backup requested {ago(data.expiredRequest.requestedAt, now)} was not made: the update task did not take
          it within a day. Check the task in Updates, then choose Back up now again.
        </Notice>
      )}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      <FactTiles
        label="Backup details"
        items={[
          {
            label: "What a backup holds",
            value: "Database, files and keys",
            hint: "Pages, members, events, form responses, settings and every uploaded file, all from the same moment.",
            icon: "archive",
          },
          {
            label: "Saved backups",
            value: `${data.backups.length} saved`,
            hint: newest
              ? `Newest: ${when(newest.createdAt)} (${size(newest.bytes)}). Automatic ones are limited to ${data.limit}.`
              : `None yet. Automatic ones are limited to ${data.limit}.`,
            icon: "duplicate",
          },
          ...(result
            ? [
                {
                  label: "Last request",
                  value: result.outcome === "created" ? "Backed up" : "Not backed up",
                  hint: `${ago(result.at, now)}. ${result.message}`,
                  icon: "clock" as const,
                },
              ]
            : []),
        ]}
      />
      {!data.canManage && <p className="field-help">Only the club&apos;s owner can make or download backups.</p>}
      <div className="panel form-stack">
        <h2>Saved backups</h2>
        {data.canManage && !data.canDownload && data.backups.length > 0 && (
          <div className="settings-callout">
            <Icon name="shield" />
            <p>Backups hold your members&apos; personal data, so downloading needs a recent sign-in.</p>
            <Link className="button button-outline" href={reauthentication}>
              Confirm your identity
            </Link>
          </div>
        )}
        {downloadProblem === "sign-in" && (
          <Notice>
            Downloading a backup needs a sign-in from the last 12 hours.{" "}
            <Link href={reauthentication}>Confirm your identity</Link>, then choose Download again.
          </Notice>
        )}
        {downloadProblem === "missing" && (
          <Notice>
            This backup is no longer available: it was deleted to make room or in File Manager. The list below is up
            to date.
          </Notice>
        )}
        {downloadError && <Notice>{downloadError}</Notice>}
        <BackupList data={data} onDownload={(id) => void download(id)} />
        <BackupHelp data={data} />
      </div>
    </section>
  );
}
