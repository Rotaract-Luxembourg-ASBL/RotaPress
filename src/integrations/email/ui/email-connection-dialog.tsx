"use client";
import { useState } from "react";
import { Dialog } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";
import { ChoiceCards } from "@/ui/settings-widgets";
import {
  connectionSaveSchema,
  type EmailConnectionView,
  type ConnectionInput,
} from "../email_schemas";

export function EmailConnectionDialog({
  current,
  busy,
  error,
  close,
  save,
}: {
  current?: EmailConnectionView;
  busy: boolean;
  error?: string;
  close: () => void;
  save: (input: ConnectionInput) => Promise<boolean>;
}) {
  const [value, setValue] = useState<ConnectionInput>({
    id: current?.id,
    expectedVersion: current?.version ?? 0,
    name: current?.name ?? "",
    provider: current?.provider ?? "resend",
    senderName: current?.senderName ?? "",
    senderEmail: current?.senderEmail ?? "",
    replyTo: current?.replyTo ?? "",
    smtp: current?.smtp ?? null,
  });
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<string>();
  // The saved password or key still applies while the provider and SMTP account stay the same.
  const keepsSecret = Boolean(
    current?.hasSecret &&
      current.provider === value.provider &&
      JSON.stringify(current.smtp) === JSON.stringify(value.smtp),
  );
  const change = <K extends keyof ConnectionInput>(
    key: K,
    next: ConnectionInput[K],
  ) => setValue((v) => ({ ...v, [key]: next }));
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = connectionSaveSchema.safeParse({
      ...value,
      ...(secret ? { secret } : {}),
    });
    if (!parsed.success) {
      setProblem(parsed.error.issues.map((i) => i.message).join(" "));
      return;
    }
    setProblem(undefined);
    if (await save(parsed.data)) close();
  }
  return (
    <Dialog
      title={current ? "Edit email account" : "Add email account"}
      onClose={close}
      canClose={() => !busy}
    >
      <form
        className="email-connection-form"
        onSubmit={(event) => void submit(event)}
      >
        <p>
          {current?.isDefault
            ? "This account sends your sign-in codes. When you save, RotaPress first sends a test email to you with the new details, and saves them only if the email service accepts it."
            : "Save the account, send yourself a test email, then choose Send with this."}
        </p>
        <fieldset disabled={busy}>
          <label>
            Name for this account
            <input
              required
              maxLength={80}
              value={value.name}
              placeholder="Community email"
              onChange={(e) => change("name", e.target.value)}
            />
          </label>
          <ChoiceCards
            legend="How this account sends email"
            name="email-provider"
            value={value.provider}
            onChange={(provider) => {
              setValue({
                ...value,
                provider,
                smtp:
                  provider === "smtp"
                    ? { host: "", port: 587, username: "" }
                    : null,
              });
              setSecret("");
            }}
            options={[
              {
                value: "resend",
                label: "Resend",
                description: "An email sending service. You need a key from resend.com.",
              },
              {
                value: "smtp",
                label: "Your email provider (SMTP)",
                description:
                  "Any mailbox, such as the one from your web hosting. You need its server name, username and password.",
              },
            ]}
          />
          <div className="email-field-pair">
            <label>
              Sender name
              <input
                required
                maxLength={100}
                value={value.senderName}
                onChange={(e) => change("senderName", e.target.value)}
              />
            </label>
            <label>
              Sender email
              <input
                type="email"
                required
                maxLength={254}
                placeholder="hello@yourclub.org"
                value={value.senderEmail}
                onChange={(e) => change("senderEmail", e.target.value)}
              />
            </label>
          </div>
          <p className="muted">
            Use an address your email provider lets you send from.
          </p>
          {value.smtp && (
            <>
              <label>
                Outgoing mail server (SMTP)
                <input
                  required
                  value={value.smtp.host}
                  placeholder="smtp.your-provider.com"
                  onChange={(e) =>
                    change("smtp", { ...value.smtp!, host: e.target.value })
                  }
                />
              </label>
              <label>
                Secure connection
                <select
                  value={value.smtp.port}
                  onChange={(e) =>
                    change("smtp", {
                      ...value.smtp!,
                      port: Number(e.target.value) as 465 | 587,
                    })
                  }
                >
                  <option value={587}>Port 587 · STARTTLS required</option>
                  <option value={465}>Port 465 · TLS</option>
                </select>
              </label>
              <label>
                Username
                <input
                  required
                  autoComplete="off"
                  value={value.smtp.username}
                  onChange={(e) =>
                    change("smtp", { ...value.smtp!, username: e.target.value })
                  }
                />
              </label>
            </>
          )}
          <label>
            <span>
              {value.provider === "resend" ? "Resend API key" : "Password"}
              {keepsSecret && (
                <span className="status-badge email-secret-saved">Saved</span>
              )}
            </span>
            <input
              type="password"
              autoComplete="new-password"
              maxLength={200}
              required={!keepsSecret}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          <p className="muted">
            {keepsSecret
              ? `Leave empty to keep the saved ${value.provider === "resend" ? "key" : "password"}. `
              : ""}
            It is stored encrypted and never shown again.
          </p>
          <details>
            <summary>Reply address (optional)</summary>
            <label>
              Reply-to email
              <input
                type="email"
                value={value.replyTo}
                onChange={(e) => change("replyTo", e.target.value)}
              />
            </label>
          </details>
        </fieldset>
        {(problem || error) && <Notice>{problem ?? error}</Notice>}
        <div className="email-actions">
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={close}
          >
            Cancel
          </button>
          <button className="button button-accent" disabled={busy}>
            {busy
              ? current?.isDefault
                ? "Testing…"
                : "Saving…"
              : current?.isDefault
                ? "Test and save changes"
                : "Save email account"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
