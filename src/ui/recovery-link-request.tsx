"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { errorMessage, request } from "./api";

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "error"; message: string };

/**
 * "Email a recovery link" on /recovery (shared hosting). The confirmation is the
 * same for every address: the page never says whether it is the owner email,
 * and the link only ever goes to that mailbox. Signed in, the field starts with
 * the account's address; the owner's signed-in requests have their own allowance.
 */
export function RecoveryLinkRequest({
  again = false,
  email: signedInEmail,
}: {
  again?: boolean;
  /** The signed-in account's address. */
  email?: string;
}) {
  const id = useId();
  const [email, setEmail] = useState(signedInEmail ?? "");
  const [state, setState] = useState<State>({ kind: "idle" });
  const field = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!field.current?.checkValidity()) {
      setState({
        kind: "error",
        message:
          "Enter the owner email address, for example owner@your-club.org.",
      });
      field.current?.focus();
      return;
    }
    setState({ kind: "sending" });
    try {
      await request("/api/recovery/link", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setState({ kind: "sent" });
    } catch (cause: unknown) {
      setState({ kind: "error", message: errorMessage(cause) });
    }
  }

  const sending = state.kind === "sending";
  return (
    <section className="panel" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>
        {again ? "Ask for a new recovery link" : "Email a recovery link"}
      </h2>
      <p className="muted section-description">
        Enter the owner email that was entered when RotaPress was installed.
        RotaPress emails a private link to that address. Nothing changes until
        the owner opens the link and signs in, and the link is never shown on
        this page.
      </p>
      <form
        className="form-stack"
        onSubmit={submit}
        noValidate
        aria-busy={sending || undefined}
      >
        <label htmlFor={`${id}-email`}>Owner email</label>
        <input
          ref={field}
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          spellCheck={false}
          required
          maxLength={254}
          value={email}
          aria-invalid={state.kind === "error" || undefined}
          aria-describedby={state.kind === "error" ? `${id}-error` : undefined}
          onChange={(event) => {
            setEmail(event.target.value);
            if (state.kind === "error") setState({ kind: "idle" });
          }}
        />
        <button
          type="submit"
          className="button button-accent"
          disabled={sending}
        >
          {sending ? "Sending…" : "Email a recovery link"}
        </button>
      </form>
      {state.kind === "error" && (
        <p id={`${id}-error`} className="notice notice-error" role="alert">
          {state.message}
        </p>
      )}
      <div role="status" aria-live="polite">
        {state.kind === "sent" && (
          <div className="notice notice-success">
            <p>
              <strong>Request received.</strong> If this is the owner email,
              a recovery link is on its way to it. Open the link within one
              hour, in the browser you will use to sign in.
            </p>
            <p>
              No email after ten minutes? Check the spam folder and the
              spelling of the address, then ask again. RotaPress sends at most
              three links an hour and ten a day.
              {signedInEmail
                ? ""
                : " If someone else keeps asking with the owner email, sign in with it first and ask again: a signed-in owner has a separate allowance."}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
