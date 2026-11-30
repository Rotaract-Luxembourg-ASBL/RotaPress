"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { errorMessage, request } from "./api";

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent" }
  | { kind: "error"; message: string };

/**
 * "Email a new setup link" on the installation status page of shared hosting.
 * The confirmation is the same for every address: the page never says whether
 * it is the owner email, and the link only ever goes to that mailbox.
 */
export function SetupLinkRequest() {
  const id = useId();
  const [email, setEmail] = useState("");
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
      await request("/api/setup/link", {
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
    <section
      className="install-status-request"
      aria-labelledby={`${id}-heading`}
    >
      <h2 id={`${id}-heading`}>Email a new setup link</h2>
      <p>
        A setup link works for one hour. If the owner’s link has expired or
        never arrived, enter the owner email that was entered in the installer.
        RotaPress emails a new private link to that address, and earlier links
        stop working. The link is never shown on this page.
      </p>
      <form onSubmit={submit} noValidate aria-busy={sending || undefined}>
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
        <button type="submit" className="button button-dark" disabled={sending}>
          {sending ? "Sending…" : "Email a new setup link"}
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
              <strong>Request received.</strong> If this is the owner email
              entered in the installer, a new setup link is on its way to it,
              unless one was sent in the last ten minutes: then use that one.
              Open the link within one hour.
            </p>
            <p>
              No email after ten minutes? Check the spam folder and the spelling
              of the address, then ask again. RotaPress sends at most one new
              link every ten minutes, three an hour and ten a day.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
