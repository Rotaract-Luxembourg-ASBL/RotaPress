"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { type CurrentUser, errorMessage, request, useResource } from "./api";
import { Arrow, Loading, Notice, PageHeading } from "./primitives";
import { RecoveryLinkRequest } from "./recovery-link-request";
import { RecoveryProgressPanel } from "./recovery-progress";

/**
 * /recovery. On shared hosting the owner can start recovery here by email; a
 * claim issued in Terminal (`recover-owner`) can always be pasted once signed in.
 */
export function RecoveryForm({ emailRecovery }: { emailRecovery: boolean }) {
  const { data: me, error: loadError } = useResource<CurrentUser>("/api/me");
  const [opening, setOpening] = useState(true);
  const [opened, setOpened] = useState(false);
  const [openError, setOpenError] = useState<string>();

  useEffect(() => {
    /** Opens a link in the address bar; false when there is none. */
    function openLink(): boolean {
      const incoming = new URLSearchParams(window.location.hash.slice(1)).get(
        "recovery",
      );
      if (!incoming || !emailRecovery) return false;
      // The link's secret leaves the address bar and goes into a private cookie.
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
      setOpening(true);
      setOpenError(undefined);
      void request("/api/recovery/link/open", {
        method: "POST",
        body: JSON.stringify({ link: incoming }),
      })
        .then(() => setOpened(true))
        .catch((cause: unknown) => setOpenError(errorMessage(cause)))
        .finally(() => setOpening(false));
      return true;
    }
    queueMicrotask(() => {
      if (!openLink()) setOpening(false);
    });
    // A link pasted into a tab already on this page changes only the fragment.
    const onHashChange = () => void openLink();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [emailRecovery]);

  return (
    <main id="main-content" className="content-width setup-page">
      <PageHeading
        eyebrow="Owner recovery"
        title="Return to your club."
        description={
          emailRecovery
            ? "The club owner can get back in with a link emailed to the owner email."
            : "Restore owner access with a recovery claim and your verified owner email."
        }
      />
      {loadError ? (
        <Notice>{loadError}</Notice>
      ) : !me || opening ? (
        <Loading />
      ) : (
        <div className="settings-grid">
          <div className="recovery-column">
            {openError && <Notice>{openError}</Notice>}
            {!me.actor ? (
              opened ? (
                <section className="panel">
                  <h2>Sign in to continue</h2>
                  <p>
                    Your recovery link is open in this browser. Sign in with
                    the owner email it was sent to, then come back to this page
                    to finish.
                  </p>
                  <Link
                    href="/sign-in?next=/recovery"
                    className="button button-accent"
                  >
                    Sign in with the owner email <Arrow />
                  </Link>
                </section>
              ) : (
                <>
                  {emailRecovery && <RecoveryLinkRequest />}
                  <section className="panel">
                    <h2>
                      {emailRecovery
                        ? "Have a recovery claim from Terminal?"
                        : "Verify the owner email"}
                    </h2>
                    <p>
                      Sign in with the owner email first. You can then paste
                      the claim that <code>recover-owner</code> wrote to the
                      private data folder.
                    </p>
                    <Link
                      href="/sign-in?next=/recovery"
                      className="button button-dark"
                    >
                      Sign in <Arrow />
                    </Link>
                  </section>
                </>
              )
            ) : emailRecovery ? (
              <>
                <RecoveryProgressPanel email={me.actor.email} />
                <details className="panel recovery-claim">
                  <summary>Have a recovery claim from Terminal?</summary>
                  <ClaimForm email={me.actor.email} />
                </details>
              </>
            ) : (
              <section className="panel">
                <h2>Owner recovery</h2>
                <ClaimForm email={me.actor.email} />
              </section>
            )}
          </div>
          <aside className="settings-aside">
            <p className="eyebrow">Protected recovery</p>
            <h2>
              A deliberate
              <br />
              way back.
            </h2>
            {emailRecovery ? (
              <ol className="recovery-steps">
                <li>Email a link to the owner email entered at installation.</li>
                <li>Open it and sign in with that address.</li>
                <li>
                  Confirm. Within about five minutes RotaPress signs you out
                  everywhere else and opens administration.
                </li>
              </ol>
            ) : null}
            <p>
              Recovery never creates an owner or changes anyone’s role. Without
              access to the owner’s mailbox, a link is of no use, and asking for
              one changes nothing.
            </p>
          </aside>
        </div>
      )}
    </main>
  );
}

/** Redeems a claim issued in Terminal with `recover-owner`. */
function ClaimForm({ email }: { email: string }) {
  const router = useRouter();
  const [claim, setClaim] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await request("/api/recovery", {
        method: "POST",
        body: JSON.stringify({ claim }),
      });
      setClaim("");
      router.replace("/admin");
      router.refresh();
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="muted section-description">You are signed in as {email}.</p>
      {error && <Notice>{error}</Notice>}
      <form className="form-stack" onSubmit={submit}>
        <label>
          Recovery claim
          <input
            name="claim"
            type="password"
            autoComplete="off"
            value={claim}
            onChange={(event) => setClaim(event.target.value)}
            maxLength={256}
            required
            aria-describedby="recovery-help"
          />
        </label>
        <p id="recovery-help" className="field-help">
          The single-use claim from <code>recover-owner</code>, in
          <code> recovery-claim.txt</code>. It works for 15 minutes, and only
          for the owner it was issued to.
        </p>
        <button
          type="submit"
          className="button button-accent"
          disabled={busy}
        >
          {busy ? "Restoring access…" : "Recover owner access"}
          <Arrow />
        </button>
      </form>
    </>
  );
}
