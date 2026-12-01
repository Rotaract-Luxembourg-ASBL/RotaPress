"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { authClient } from "@/core/auth/client";
import { emailCodePolicy } from "@/core/auth/email_code_policy";
import {
  signInDestination,
  signInErrorCallbackURL,
} from "@/core/auth/sign_in_destination";
import {
  type CurrentUser,
  errorMessage,
  recentSignInConfirmedEvent,
  recentSignInRequiredEvent,
} from "./api";
import { Dialog } from "./dialog";
import { GoogleSignInButton } from "./google-sign-in-button";
import { Notice } from "./primitives";

/** Offers "Confirm it's you" when the server refuses a sensitive change for an
 * older sign-in. The server still decides; this only starts a normal sign-in. */
export function RecentSignInPrompt({ me }: { me: CurrentUser }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(recentSignInRequiredEvent, show);
    return () => window.removeEventListener(recentSignInRequiredEvent, show);
  }, []);
  if (!open || !me.actor) return null;
  return (
    <ConfirmIdentityDialog
      email={me.actor.email}
      emailCodes={!me.signIn.googleOnly}
      google={me.googleConfigured}
      onClose={() => setOpen(false)}
    />
  );
}

/** Return to this administration page after Google, when it is a page
 * sign-in accepts; otherwise the administration home. */
function returnPath() {
  const here = window.location.pathname + window.location.search;
  return signInDestination(here) === here ? here : "/admin";
}

function ConfirmIdentityDialog({
  email,
  emailCodes,
  google,
  onClose,
}: {
  email: string;
  emailCodes: boolean;
  google: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState<"choose" | "code" | "done">("choose");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const codeRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
    if (step === "done") doneRef.current?.focus();
  }, [step]);

  async function sendCode() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      });
      if (result.error)
        throw new Error(result.error.message || "The code could not be sent.");
      setStep("code");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await authClient.signIn.emailOtp({ email, otp: code });
      if (result.error)
        throw new Error(
          result.error.message || "The code could not be verified.",
        );
      setStep("done");
      window.dispatchEvent(new Event(recentSignInConfirmedEvent));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    setBusy(true);
    setError(undefined);
    const destination = returnPath();
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: destination,
        errorCallbackURL: signInErrorCallbackURL(destination, true),
      });
      if (result.error)
        throw new Error(
          result.error.message || "Google sign-in could not start.",
        );
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={step === "done" ? "You're confirmed" : "Confirm it's you"}
      onClose={onClose}
      canClose={() => !busy}
    >
      <div className="form-stack recent-sign-in-dialog">
        {step === "choose" && (
          <>
            <p>This change needs a recent sign-in as {email}.</p>
            {error && <Notice>{error}</Notice>}
            <div className="form-actions">
              {emailCodes && (
                <button
                  type="button"
                  className="button button-accent"
                  disabled={busy}
                  onClick={() => void sendCode()}
                >
                  {busy ? "Sending…" : "Email me a code"}
                </button>
              )}
              {google && (
                <GoogleSignInButton
                  disabled={busy}
                  onClick={() => void continueWithGoogle()}
                >
                  Continue with Google
                </GoogleSignInButton>
              )}
              <button
                type="button"
                className="button button-outline"
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </button>
            </div>
          </>
        )}
        {step === "code" && (
          <form className="form-stack" onSubmit={verify}>
            <label className="form-stack">
              <span>Enter the code we sent to {email}.</span>
              <input
                ref={codeRef}
                className="otp-input"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern={`[0-9]{${emailCodePolicy.length}}`}
                minLength={emailCodePolicy.length}
                maxLength={emailCodePolicy.length}
                required
                value={code}
                onChange={(event) =>
                  setCode(event.target.value.replace(/\D/g, ""))
                }
              />
            </label>
            {error && <Notice>{error}</Notice>}
            <div className="form-actions">
              <button
                type="submit"
                className="button button-accent"
                disabled={busy}
              >
                {busy ? "Confirming…" : "Confirm"}
              </button>
              <button
                type="button"
                className="button button-outline"
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {step === "done" && (
          <>
            <p>
              Try your change again. Your page and edits are as you left them.
            </p>
            <div className="form-actions">
              <button
                ref={doneRef}
                type="button"
                className="button button-accent"
                onClick={onClose}
              >
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
