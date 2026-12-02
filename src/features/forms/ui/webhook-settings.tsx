"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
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
  const help = useId();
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
      setMessage("Webhook saved.");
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
    <section className="panel form-options">
      <h2>{formId ? "Webhook" : "Webhook for every form"}</h2>
      {!saved.deliveryEnabled && (
        <p className="muted">Webhooks are turned off on this installation.</p>
      )}
      {saved.paused && (
        <Notice>
          Paused after {pauseAfterFailedNotices} failed tries. Check the URL,
          then save to start again.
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
            Webhook URL
            <input
              type="url"
              value={endpoint}
              required
              placeholder="https://your-service.org/hooks/rotapress"
              onChange={(event) => setEndpoint(event.target.value)}
            />
          </label>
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
              aria-describedby={help}
              onChange={(event) => setSecret(event.target.value)}
            />
          </label>
          <p id={help} className="field-help">
            At least 32 characters.
          </p>
          <label className="forms-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span>Send new responses</span>
          </label>
          <label className="forms-check">
            <input
              type="checkbox"
              checked={statusEvents}
              onChange={(event) => setStatusEvents(event.target.checked)}
            />
            <span>Send status changes</span>
          </label>
          <div>
            <button className="button button-accent" disabled={busy}>
              {busy ? "Saving…" : "Save webhook"}
            </button>
          </div>
        </fieldset>
      </form>
      <dl className="form-webhook-facts" aria-label="Request format">
        <dt>Contents</dt>
        <dd>Response reference, status and a private link. No answers.</dd>
        <dt>Signature</dt>
        <dd>
          <code>X-RotaPress-Signature</code>, HMAC-SHA256 of{" "}
          <code>timestamp.body</code>
        </dd>
        <dt>Timestamp</dt>
        <dd>
          <code>X-RotaPress-Timestamp</code>
        </dd>
        <dt>Delivery ID</dt>
        <dd>
          <code>X-RotaPress-Id</code>
        </dd>
        <dt>Success</dt>
        <dd>Any 2xx response. Up to 5 tries.</dd>
        <dt>URL</dt>
        <dd>Public HTTPS only, no redirects.</dd>
      </dl>
      <h3>Recent deliveries</h3>
      {!saved.deliveries.length ? (
        <p className="muted">Nothing sent yet.</p>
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
