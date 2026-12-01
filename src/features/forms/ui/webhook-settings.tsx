"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import { CheckList, Disclosure } from "@/ui/settings-widgets";
import { webhookSaveSchema, type WebhookSettings } from "../webhook_schemas";
import type { SubmissionStatus } from "../form_schemas";
import { responseStatusNames } from "./response-status";

/** Mirrors webhook_pause.ts, which is server-only. */
const pauseAfterFailedNotices = 3;
const noticeStatusNames: Record<string, string> = {
  pending: "Waiting to send",
  processing: "Waiting to send",
  sent: "Sent",
  failed: "Could not be sent",
  cancelled: "Cancelled",
};

/** The address of one form's webhook, or without a form the club's. */
const base = (formId?: string) =>
  formId ? `/api/admin/forms/${formId}` : "/api/admin/forms";

export function WebhookSettingsPanel({
  formId,
  archived = false,
}: {
  /** Leave out for the club's webhook that hears about every form. */
  formId?: string;
  archived?: boolean;
}) {
  const { data, error } = useResource<WebhookSettings>(
    `${base(formId)}/webhook`,
  );
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  return <WebhookForm initial={data} formId={formId} archived={archived} />;
}

function WebhookForm({
  initial,
  formId,
  archived,
}: {
  initial: WebhookSettings;
  formId?: string;
  archived: boolean;
}) {
  const [saved, setSaved] = useState(initial);
  const [endpoint, setEndpoint] = useState(initial.endpoint);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [statusEvents, setStatusEvents] = useState(initial.statusEvents);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  async function save(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setMessage(undefined);
    const parsed = webhookSaveSchema.safeParse({
      endpoint,
      enabled,
      statusEvents,
      expectedRevision: saved.revision,
      ...(secret ? { secret } : {}),
    });
    if (!parsed.success) {
      setError(parsed.error.issues.map((issue) => issue.message).join(" "));
      return;
    }
    setBusy(true);
    try {
      const next = await request<WebhookSettings>(`${base(formId)}/webhook`, {
        method: "POST",
        body: JSON.stringify(parsed.data),
      });
      setSaved(next);
      setSecret("");
      setMessage(
        "Saved. Notifications that were waiting are cancelled; new responses use these settings.",
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function retry(deliveryId: string) {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      setSaved(
        await request<WebhookSettings>(`${base(formId)}/webhook-retry`, {
          method: "POST",
          body: JSON.stringify({ deliveryId }),
        }),
      );
      setMessage("The notification will be sent again.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel forms-settings">
      <h2>
        {formId
          ? "Tell another app about new responses"
          : "Tell another app about every form's responses"}
      </h2>
      <p>
        {formId
          ? "When this form gets a response, RotaPress can notify another app, such as a spreadsheet or a chat tool."
          : "Set one address once and it hears about new responses to every form, including event forms. A form's own address keeps working beside it."}
      </p>
      <Disclosure summary="What is sent">
        <CheckList
          items={[
            "A notice that a response arrived, with its reference and a private link to it.",
            "If you choose it below, a notice each time a response is marked New, In progress or Closed, with that status.",
            "Answers, names and email addresses are never included.",
            "Event registration forms send a registration notice.",
          ]}
        />
      </Disclosure>
      {!saved.deliveryEnabled && (
        <Notice>
          Sending to other apps is turned off on this installation. You can fill
          this in now; notifications wait until it is turned on.
        </Notice>
      )}
      {saved.paused && (
        <Notice>
          Paused. The other app did not accept the last{" "}
          {pauseAfterFailedNotices} notices, so RotaPress stopped trying. Check
          the address, then save to start again.
        </Notice>
      )}
      {error && <Notice>{error}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      <form onSubmit={save}>
        <fieldset
          className="form-stack forms-fieldset"
          disabled={busy || archived}
        >
          <label>
            Address of the other app
            <input
              type="url"
              value={endpoint}
              required
              placeholder="https://your-service.org/hooks/rotapress"
              onChange={(event) => setEndpoint(event.target.value)}
            />
          </label>
          <p className="field-help">
            The https:// address the other app gives you for incoming
            notifications (its webhook URL).
          </p>
          <label>
            {saved.secretConfigured
              ? "Replace signing secret (optional)"
              : "Signing secret"}
            <input
              type="password"
              autoComplete="new-password"
              value={secret}
              minLength={32}
              maxLength={128}
              required={!saved.secretConfigured}
              onChange={(event) => setSecret(event.target.value)}
            />
          </label>
          <p className="field-help">
            A password both sides know, at least 32 characters. Enter the same
            one in the other app. It is stored encrypted and never shown.
          </p>
          <label className="forms-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span>Send a notification for each new response</span>
          </label>
          <label className="forms-check">
            <input
              type="checkbox"
              checked={statusEvents}
              onChange={(event) => setStatusEvents(event.target.checked)}
            />
            <span>Also when a response is marked In progress or Closed</span>
          </label>
          <div>
            <button className="button button-accent" disabled={busy}>
              {busy ? "Saving…" : "Save notification settings"}
            </button>
          </div>
        </fieldset>
      </form>
      <Disclosure summary="Technical details">
        <p>
          Use a public HTTPS endpoint. Redirects, private networks and
          credentials in URLs are not supported.
        </p>
        <p>
          The receiver verifies the HMAC-SHA256 signature in{" "}
          <code>X-RotaPress-Signature</code> over <code>timestamp.body</code>,
          using <code>X-RotaPress-Timestamp</code>. Deduplicate by{" "}
          <code>X-RotaPress-Id</code> and reject stale timestamps. Return a 2xx
          response to acknowledge delivery.
        </p>
        <p>
          Delivery is retried up to five times. Changing the destination, secret
          or enabled setting cancels older queued deliveries. A request already
          in flight may finish.
        </p>
      </Disclosure>
      <h3>Recent notifications</h3>
      {!saved.deliveries.length ? (
        <p className="muted">
          Nothing sent yet. New responses appear here once sending is switched
          on.
        </p>
      ) : (
        <ul className="forms-list">
          {saved.deliveries.map((delivery) => (
            <li key={delivery.id}>
              <div>
                <Link
                  href={`/admin/forms/${delivery.formId}/submissions/${delivery.submissionId}`}
                >
                  View response
                </Link>
                <p className="field-help">
                  {delivery.event === "status_changed"
                    ? `Status changed to ${responseStatusNames[delivery.responseStatus as SubmissionStatus] ?? delivery.responseStatus}`
                    : "New response"}{" "}
                  · {new Date(delivery.createdAt).toLocaleString()} ·{" "}
                  {noticeStatusNames[delivery.status] ?? delivery.status} ·{" "}
                  {delivery.attempts}{" "}
                  {delivery.attempts === 1 ? "try" : "tries"}
                </p>
                {delivery.errorCode && (
                  <p className="field-help">
                    {delivery.errorCode === "CONFIGURATION_CHANGED"
                      ? "Cancelled because these settings changed"
                      : delivery.errorCode === "DELIVERY_NO_LONGER_AUTHORIZED"
                        ? "Stopped because the feature was turned off"
                        : "The other app did not confirm it"}
                  </p>
                )}
              </div>
              {delivery.status === "failed" && saved.enabled && (
                <button
                  type="button"
                  className="button button-outline"
                  disabled={busy}
                  onClick={() => retry(delivery.id)}
                >
                  Send again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
