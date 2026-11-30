"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, request } from "./api";
import { Arrow, Loading, Notice } from "./primitives";
import { RecoveryLinkRequest } from "./recovery-link-request";

/** GET /api/recovery/request (RecoveryLinkService.progress). */
export type RecoveryProgress = {
  available: boolean;
  state: "none" | "waiting" | "ready" | "refused" | "expired" | "completed";
  link: boolean;
  requestedAt: string | null;
  expiresAt: string | null;
  message: string | null;
  task: { state: "ok" | "missing" | "late"; lastRunAt: string | null };
};

const pollMs = 15_000;
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * The signed-in part of owner recovery by email: confirm the opened link, wait
 * for the update task, then finish. The server decides every step.
 */
export function RecoveryProgressPanel({ email }: { email: string }) {
  const router = useRouter();
  const [progress, setProgress] = useState<RecoveryProgress>();
  const [loadError, setLoadError] = useState<string>();
  const [error, setError] = useState<string>();
  // A start refused because the sign-in is too old (401) offers a fresh sign-in.
  const [signInAgain, setSignInAgain] = useState(false);
  const [busy, setBusy] = useState<"start" | "finish" | null>(null);
  const finishing = useRef(false);

  const load = useCallback(async () => {
    try {
      setProgress(await request<RecoveryProgress>("/api/recovery/request"));
      setLoadError(undefined);
    } catch (cause: unknown) {
      setLoadError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  useEffect(() => {
    if (progress?.state !== "waiting") return;
    const timer = window.setInterval(() => void load(), pollMs);
    return () => window.clearInterval(timer);
  }, [progress?.state, load]);

  const finish = useCallback(async () => {
    if (finishing.current) return;
    finishing.current = true;
    setBusy("finish");
    setError(undefined);
    try {
      await request("/api/recovery/request", {
        method: "POST",
        body: JSON.stringify({ step: "finish" }),
      });
      router.replace("/admin");
      router.refresh();
    } catch (cause: unknown) {
      // Shown with Try again; a sign-in that is too old (401) offers a new one.
      finishing.current = false;
      setError(errorMessage(cause));
      setSignInAgain(cause instanceof ApiError && cause.status === 401);
      setBusy(null);
      await load();
    }
  }, [load, router]);

  // The claim is issued: finish at once, as the owner already confirmed.
  useEffect(() => {
    if (progress?.state === "ready" && progress.link)
      queueMicrotask(() => void finish());
  }, [progress?.state, progress?.link, finish]);

  async function start() {
    setBusy("start");
    setError(undefined);
    setSignInAgain(false);
    try {
      setProgress(
        await request<RecoveryProgress>("/api/recovery/request", {
          method: "POST",
          body: JSON.stringify({ step: "start" }),
        }),
      );
    } catch (cause: unknown) {
      setError(errorMessage(cause));
      setSignInAgain(cause instanceof ApiError && cause.status === 401);
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (loadError)
    return (
      <section className="panel">
        <Notice>{loadError}</Notice>
        <button type="button" className="button button-dark" onClick={load}>
          Try again
        </button>
      </section>
    );
  if (!progress) return <Loading />;

  const errorNotice = error && (
    <Notice>
      {error}
      {signInAgain && (
        <>
          {" "}
          <Link href="/sign-in?next=/recovery&reauth=1">
            Sign in again with the owner email
          </Link>
        </>
      )}
    </Notice>
  );
  const taskNotice =
    progress.task.state === "missing" ? (
      <Notice kind="info">
        The update task is not set up on this website, and recovery from this
        page needs it. Add it under Settings → Updates, or use owner recovery in
        the hosting Terminal.
      </Notice>
    ) : progress.task.state === "late" ? (
      <Notice kind="info">
        The update task has not run for a while
        {progress.task.lastRunAt ? ` (last at ${time(progress.task.lastRunAt)})` : ""}.
        If nothing happens within ten minutes, check the Cron Jobs page of your
        hosting.
      </Notice>
    ) : null;

  if (progress.state === "waiting" || (progress.state === "ready" && progress.link))
    return (
      <section className="panel">
        <h2>
          {progress.state === "ready" ? "Finishing recovery…" : "Recovery requested"}
        </h2>
        {errorNotice}
        <div role="status" aria-live="polite">
          {progress.state === "ready" ? (
            <p>
              {error
                ? "Your other sessions are signed out, but the recovery could not be finished yet."
                : "Your other sessions are signed out. Opening administration…"}
            </p>
          ) : (
            <p>
              The update task signs you out everywhere else and finishes the
              recovery on its next run, usually within five minutes
              {progress.requestedAt ? ` (requested at ${time(progress.requestedAt)})` : ""}.
              Keep this page open; it continues by itself.
            </p>
          )}
        </div>
        {taskNotice}
        {progress.state === "waiting" && (
          <button type="button" className="button button-dark" onClick={load}>
            Check now
          </button>
        )}
        {progress.state === "ready" && error && busy === null && (
          <button
            type="button"
            className="button button-accent"
            onClick={() => void finish()}
          >
            Try again
          </button>
        )}
        {busy === "finish" && <Loading />}
      </section>
    );

  if (progress.state === "completed")
    return (
      <section className="panel">
        <h2>Owner access recovered</h2>
        <p>
          Your other sessions, API keys and AI connections were signed out, and
          your access is restored. Connect AI assistants and other apps again
          in Settings if you use them.
        </p>
        <Link href="/admin" className="button button-accent">
          Open administration <Arrow />
        </Link>
      </section>
    );

  if (progress.link && progress.state !== "ready")
    return (
      <section className="panel">
        <h2>Recover owner access</h2>
        <p className="muted section-description">
          You are signed in as {email}.
        </p>
        {errorNotice}
        <ul className="recovery-steps">
          <li>Every other device and browser signed in as {email} is signed out.</li>
          <li>
            Your API keys and AI connections stop working; connect them again
            in Settings afterwards.
          </li>
          <li>
            The club’s sign-in method, your role and the club’s members do not
            change.
          </li>
        </ul>
        {taskNotice}
        <button
          type="button"
          className="button button-accent"
          disabled={busy !== null}
          onClick={start}
        >
          {busy === "start" ? "Requesting…" : "Recover owner access"}
          <Arrow />
        </button>
      </section>
    );

  return (
    <>
      {(progress.state === "refused" || progress.state === "expired" || error) && (
        <Notice>
          {error ??
            progress.message ??
            "The recovery was not finished in time, so nothing changed. Ask for a new link."}
        </Notice>
      )}
      {progress.state === "ready" && (
        <Notice kind="info">
          Your recovery is ready to finish. Open the recovery link from your
          email again in this browser.
        </Notice>
      )}
      <RecoveryLinkRequest again={progress.state !== "none"} email={email} />
    </>
  );
}
