"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { UpdateWorkspace } from "@/core/installation/UpdateService";
import { errorMessage, request } from "./api";
import { Loading, Notice } from "./primitives";
import { ScheduledTasks } from "./scheduled-tasks";
import {
  CheckList,
  Disclosure,
  FactTiles,
  ProgressSteps,
  StatusHeader,
  SwitchRow,
} from "./settings-widgets";
import { ago } from "./time-ago";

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

// "migrate" is the same stage for a release that only updates its database.
const stepPosition: Record<string, number> = {
  check: 0,
  download: 1,
  unpack: 2,
  activate: 3,
  migrate: 3,
  restart: 4,
};
const stepNames = [
  "Check",
  "Download",
  "Unpack",
  "Back up and update",
  "Restart and check",
];
// RotaPress checks every hour; a few missed checks are worth saying.
const overdueAfterMs = 3 * 60 * 60_000;
// Opening this page checks when the last check is older than this (the server decides).
const staleAfterMs = 60 * 60_000;

/** What the last check found, in words that stay true after an update. */
function checkResult(data: Workspace) {
  const check = data.lastCheck;
  if (!check) return "RotaPress checks every hour.";
  if (check.outcome === "current") return "No newer version found.";
  // A check that found a version which is no longer available found the one
  // installed since (earlier updaters left that check as "available").
  if (check.outcome === "available")
    return data.available
      ? `Found RotaPress ${data.available.version}.`
      : `Found RotaPress ${data.version}, which is now installed.`;
  return check.message;
}

/** The state of updates in one line, with when it was last checked. */
function Status({
  data,
  now,
  checking,
  children,
}: {
  data: Workspace;
  now: number;
  checking: boolean;
  children: ReactNode;
}) {
  if (checking && !data.running)
    return (
      <StatusHeader
        live
        tone="neutral"
        working
        title="Checking for updates"
        detail="This takes a few seconds."
        badge="Checking"
      >
        {children}
      </StatusHeader>
    );
  if (data.running)
    return (
      <StatusHeader
        live
        tone="neutral"
        working
        title={`Updating to RotaPress ${data.running.version}`}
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
        title={
          data.pending.action === "update"
            ? "Getting ready to update"
            : "Checking for updates"
        }
        detail={`Requested ${ago(data.pending.requestedAt, now)}. The update task starts it, usually within a minute.`}
        badge="Waiting"
        badgeTone="warning"
      >
        {children}
      </StatusHeader>
    );
  if (data.available)
    return (
      <StatusHeader
        live
        tone="neutral"
        icon="download"
        title={`RotaPress ${data.available.version} is available.`}
        detail={
          <>
            You have RotaPress {data.version}.{" "}
            {data.available.notesUrl && (
              <a
                href={data.available.notesUrl}
                rel="noreferrer"
                target="_blank"
              >
                See what changes in {data.available.version}
              </a>
            )}
          </>
        }
        badge="Update available"
        badgeTone="warning"
      >
        {children}
      </StatusHeader>
    );
  const check = data.lastCheck;
  if (!check)
    return (
      <StatusHeader
        tone="neutral"
        icon="clock"
        title="RotaPress has not checked for updates yet."
        detail="Choose Check for updates, or wait for the next automatic check."
        badge="Not checked"
      >
        {children}
      </StatusHeader>
    );
  const checkedAgo = ago(check.at, now);
  if (check.outcome !== "current" && check.outcome !== "available")
    return (
      <StatusHeader
        live
        tone="warning"
        title="RotaPress could not check for updates."
        detail={`${check.message} Tried ${checkedAgo}.`}
        badge="Needs attention"
      >
        {children}
      </StatusHeader>
    );
  if (now - Date.parse(check.at) > overdueAfterMs)
    return (
      <StatusHeader
        tone="warning"
        icon="clock"
        title={`RotaPress last checked for updates ${checkedAgo}.`}
        detail={`RotaPress ${data.version} was the newest version then. It normally checks every hour.`}
        badge="Check overdue"
      >
        {children}
      </StatusHeader>
    );
  return (
    <StatusHeader
      live
      tone="success"
      title="RotaPress is up to date."
      detail={`Checked ${checkedAgo}. It checks again every hour.`}
      badge="Up to date"
    >
      {children}
    </StatusHeader>
  );
}

/** Installations from before the application folder move once; the update task needs it. */
function MoveNotice({ data }: { data: Workspace }) {
  if (data.layout !== "single") return null;
  return (
    <section className="panel form-stack">
      <h2>Move to automatic updates</h2>
      <p>
        This website runs from a release folder chosen in Setup Node.js App.
        Automatic updates need the RotaPress application folder, which never
        changes when RotaPress updates.
      </p>
      <p className="field-help">
        Follow “Move to automatic updates” in the automatic updates guide once;
        it takes a few minutes in File Manager and Setup Node.js App.
      </p>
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
    <SwitchRow
      label="Install new versions automatically"
      description="RotaPress installs each new version by itself, usually within an hour of its release."
      checked={checked}
      disabled={disabled}
      onChange={(next) => {
        setChecked(next);
        void save(next).then((ok) => {
          if (!ok) setChecked(!next);
        });
      }}
    />
  );
}

export function UpdateSettings({
  data: loaded,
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
  const [checking, setChecking] = useState(false);
  // A check's answer carries the whole workspace: shown until the next load replaces it.
  const [answered, setAnswered] = useState<{
    base: Workspace | undefined;
    value: Workspace;
  }>();
  const data = answered && answered.base === loaded ? answered.value : loaded;
  const autoChecked = useRef(false);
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
  /** Asks the release feed now; the page shows the answer as soon as it arrives. */
  const check = useCallback(
    async (stale: boolean, base: Workspace | undefined) => {
      setChecking(true);
      if (!stale) {
        setError("");
        setMessage("");
      }
      try {
        const answer = await request<
          UpdateWorkspace & { check?: { outcome: string; message: string } }
        >("/api/admin/settings/updates", {
          method: "POST",
          body: JSON.stringify(
            stale ? { action: "check", stale } : { action: "check" },
          ),
        });
        if (answer.supported) setAnswered({ base, value: answer });
        if (!stale && answer.check?.outcome === "busy")
          setError(answer.check.message);
      } catch (cause) {
        if (!stale) setError(errorMessage(cause));
      } finally {
        setChecking(false);
        refresh();
      }
    },
    [refresh],
  );
  // Opening the page checks when the last check is over an hour old, without
  // holding the page: the status shows "Checking" until the answer arrives.
  const lastCheckAt = data?.lastCheck ? Date.parse(data.lastCheck.at) : null;
  const shouldCheck = Boolean(
    data?.canManage &&
    data.layout === "stable" &&
    !working &&
    (lastCheckAt === null || now - lastCheckAt > staleAfterMs),
  );
  useEffect(() => {
    if (!shouldCheck || autoChecked.current) return;
    autoChecked.current = true;
    void check(true, loaded);
  }, [shouldCheck, check, loaded]);
  if (loadError) return <Notice>{loadError}</Notice>;
  if (!data) return <Loading />;
  const action = data.available ? "update" : "check";
  const step = data.running ? (stepPosition[data.running.step] ?? -1) : -1;
  return (
    <section className="form-stack">
      <Status data={data} now={now} checking={checking}>
        {data.canManage && (
          <button
            type="button"
            className={`button ${action === "update" ? "button-accent" : "button-outline"}`}
            disabled={busy || checking || working || data.layout === "single"}
            onClick={() =>
              action === "update"
                ? void send(
                    "POST",
                    { action },
                    "Update requested. The update task starts it within a minute; you can leave this page.",
                  )
                : void check(false, loaded)
            }
          >
            {action === "update"
              ? `Update to ${data.available?.version} now`
              : "Check for updates"}
          </button>
        )}
      </Status>
      {step >= 0 && (
        <div className="panel">
          <ProgressSteps
            label="Update progress"
            steps={stepNames}
            current={step}
          />
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      <FactTiles
        label="Update details"
        items={[
          {
            label: "Installed version",
            value: `RotaPress ${data.version}`,
            icon: "check",
          },
          {
            label: "Last checked",
            value: data.lastCheck ? ago(data.lastCheck.at, now) : "Not yet",
            hint: checkResult(data),
            icon: "clock",
          },
          ...(data.lastResult
            ? [
                {
                  label: "Last update",
                  value: results[data.lastResult.kind] ?? "Update",
                  hint: `${ago(data.lastResult.at, now)}. ${data.lastResult.message}${
                    data.lastResult.notifyNote
                      ? ` ${data.lastResult.notifyNote}`
                      : emailed[data.lastResult.notified]
                  }`,
                  icon: "refresh" as const,
                },
              ]
            : []),
        ]}
      />
      {data.emailSettings &&
        (data.emailSettings.outcome === "failed" ||
          now - Date.parse(data.emailSettings.at) < 14 * 24 * 60 * 60_000) && (
          <Notice
            kind={data.emailSettings.outcome === "failed" ? "error" : "info"}
          >
            Email settings in rotapress.env ({ago(data.emailSettings.at, now)}):{" "}
            {data.emailSettings.message}
          </Notice>
        )}
      {data.signing === false && (
        <Notice kind="info">
          This version of RotaPress cannot update itself yet. Automatic updates
          start with a version that can, installed once by hand.
        </Notice>
      )}
      {!data.canManage ? (
        <p className="field-help">
          Only the club&apos;s owner can start updates or change automatic
          updates.
        </p>
      ) : (
        data.layout === "single" && (
          <p className="field-help">
            Checking and updating from here become available after the move to
            the application folder, described below.
          </p>
        )
      )}
      <div className="panel form-stack">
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
        <Disclosure summary="What happens during an update">
          <CheckList
            items={[
              "Your website keeps working while RotaPress downloads and checks the new version.",
              "Before installing, it backs up the database, uploaded files and keys.",
              "After installing, it checks that the website answers.",
              "If the new version does not start and the database was not changed, it goes back to the version you have now.",
              "The owner receives an email after every update or problem.",
            ]}
          />
        </Disclosure>
      </div>
      <MoveNotice data={data} />
      <ScheduledTasks now={now} />
    </section>
  );
}
