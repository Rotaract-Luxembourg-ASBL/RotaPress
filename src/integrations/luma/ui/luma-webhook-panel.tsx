"use client";
import { CheckList, Disclosure } from "@/ui/settings-widgets";
import Link from "next/link";
import { useEffect, useState } from "react";
import { errorMessage, request, useResource } from "@/ui/api";
import { Dialog } from "@/ui/dialog";
import { Loading, Notice } from "@/ui/primitives";
import {
  webhookEventLabels,
  webhookEventTypes,
  type LumaWebhookDto,
} from "../webhook_schemas";

const endpoint = "/api/admin/integrations/luma/webhook";
type Operation = "generate" | "save" | "pause" | "remove";
const actionLabels: Record<Operation, string> = {
  generate: "Create the address for Luma",
  save: "Save and start receiving updates",
  pause: "Pause updates",
  remove: "Remove signing secret",
};

export function LumaWebhookPanel() {
  const { data, error, refresh } = useResource<LumaWebhookDto>(endpoint);
  useEffect(() => {
    window.addEventListener("luma-availability-updated", refresh);
    return () =>
      window.removeEventListener("luma-availability-updated", refresh);
  }, [refresh]);
  return (
    <section
      className="panel form-stack"
      aria-labelledby="luma-updates-title"
    >
      <div>
        <h2 id="luma-updates-title">Updates from Luma (optional)</h2>
        <p>
          Luma can tell RotaPress when an event or a registration changes.
        </p>
      </div>
      {error && (
        <Notice>
          {error}{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      {data && !error && (
        <WebhookSettings key={data.version} data={data} refresh={refresh} />
      )}
    </section>
  );
}

function WebhookSettings({
  data,
  refresh,
}: {
  data: LumaWebhookDto;
  refresh: () => void;
}) {
  const [secret, setSecret] = useState("");
  const [selected, setSelected] = useState<LumaWebhookDto["eventTypes"]>(
    data.eventTypes.length ? data.eventTypes : [...webhookEventTypes],
  );
  const [review, setReview] = useState<Operation>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState(false);
  function open(operation: Operation) {
    setConfirmed(false);
    setProblem(undefined);
    setReview(operation);
  }
  async function save() {
    if (!review) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await request(endpoint, {
        method: "POST",
        body: JSON.stringify({
          operation: review,
          values: {
            expectedVersion: data.version,
            confirmed: true,
            ...(review === "save"
              ? { eventTypes: selected, ...(secret ? { secret } : {}) }
              : {}),
          },
        }),
      });
      setSecret("");
      setReview(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p
        className={`status-badge ${data.enabled && data.allowed ? "status-approved" : ""}`}
      >
        {!data.callbackUrl
          ? "Not set up"
          : data.enabled && data.allowed
            ? "Receiving updates"
            : "Paused"}
      </p>
      {data.localOnly && (
        <Notice kind="info">
          Local testing only. Luma cannot deliver to this loopback address. Live
          setup needs an authorized public HTTPS installation.
        </Notice>
      )}
      <Disclosure summary="What updates do">
        <CheckList
          items={[
            "Updates are listed below so you can see what changed in Luma.",
            "They never bring in guests, publish events or change bookings by themselves.",
            "To refresh an event's guests, use the Luma controls inside that event.",
          ]}
        />
      </Disclosure>
      {!data.callbackUrl ? (
        <div>
          <button
            className="button button-outline"
            onClick={() => open("generate")}
          >
            Create the address for Luma
          </button>
        </div>
      ) : (
        <>
          <label>
            Address to paste into Luma
            <input
              readOnly
              value={data.callbackUrl}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <div>
            <button
              className="button button-outline button-small"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(data.callbackUrl!);
                  setCopied(true);
                } catch {
                  setProblem("Select the address in the field above and copy it.");
                }
              }}
            >
              Copy address
            </button>{" "}
            {copied && <span role="status">Copied</span>}
          </div>
          <ol className="settings-steps">
            <li>
              In Luma, open your calendar’s Settings → Developer → Webhooks.
              Luma Plus is required.
            </li>
            <li>
              Create a webhook there with the address above and the same
              kinds of update you tick below.
            </li>
            <li>
              Copy Luma’s signing secret into the field below, then save.
            </li>
          </ol>
          <p>
            <a
              href="https://help.luma.com/p/webhooks"
              target="_blank"
              rel="noopener noreferrer"
            >
              Luma webhook setup guide
            </a>
            . Creating the address changes nothing in Luma.
          </p>
          <fieldset>
            <legend>Which updates to receive</legend>
            <div className="webhook-event-options">
              {webhookEventTypes.map((type) => (
                <label className="forms-check" key={type}>
                  <input
                    type="checkbox"
                    checked={selected.includes(type)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, type]
                          : selected.filter((t) => t !== type),
                      )
                    }
                  />
                  {webhookEventLabels[type]}
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            {data.hasSecret
              ? "Replacement signing secret"
              : "Luma signing secret"}
            <input
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              value={secret}
              maxLength={246}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          <p className="muted">
            {data.hasSecret
              ? "A signing secret is stored. Leave the field empty to keep it."
              : "Enter the whsec_ secret generated by Luma, not your calendar API key."}{" "}
            It is encrypted and never displayed again.
          </p>
          {!data.allowed && (
            <Notice kind="info">
              Turn on Luma at the top of this page, and Events in Settings →
              Features, before receiving updates.
            </Notice>
          )}
          {!data.encryptionReady && (
            <Notice>
              The secret cannot be saved yet. Whoever installed RotaPress
              needs to finish its setup first.
            </Notice>
          )}
          <div className="webhook-actions">
            <button
              className="button button-accent"
              disabled={
                !data.allowed ||
                !data.encryptionReady ||
                !selected.length ||
                (!secret && !data.hasSecret)
              }
              onClick={() => open("save")}
            >
              Save and start receiving updates
            </button>
            {data.enabled && (
              <button
                className="button button-outline"
                onClick={() => open("pause")}
              >
                Pause updates
              </button>
            )}
            {data.hasSecret && (
              <button
                className="button button-outline"
                onClick={() => open("remove")}
              >
                Remove signing secret
              </button>
            )}
          </div>
        </>
      )}
      {problem && !review && <Notice>{problem}</Notice>}
      <div className="form-stack">
        <div className="webhook-actions">
          <h3>Recent updates from Luma</h3>
          <button
            className="button button-outline button-small"
            onClick={refresh}
          >
            Refresh
          </button>
        </div>
        <p className="muted">
          The latest 10 from the last 30 days. Guest details and payment
          data are not kept here.
        </p>
        {data.receipts.length ? (
          <ul className="webhook-receipts">
            {data.receipts.map((receipt) => (
              <li key={receipt.id}>
                <div>
                  <strong>{webhookEventLabels[receipt.eventType]}</strong>
                  <br />
                  <time dateTime={receipt.receivedAt}>
                    {new Date(receipt.receivedAt).toLocaleString()}
                  </time>
                  {receipt.sourceLabel && (
                    <p className="small">
                      Booking source: {receipt.sourceLabel}
                    </p>
                  )}
                </div>
                {receipt.eventId ? (
                  <Link
                    href={`/admin/events/${receipt.eventId}?tab=participation${receipt.sourceId ? `&sourceId=${encodeURIComponent(receipt.sourceId)}` : ""}`}
                    className="button button-outline button-small"
                  >
                    Review event
                  </Link>
                ) : (
                  <span className="muted">No linked event</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>No verified notifications received.</p>
        )}
      </div>
      {review && (
        <Dialog
          title="Updates from Luma"
          onClose={() => setReview(undefined)}
          canClose={() => !busy}
        >
          <div className="form-stack">
            <p>
              <strong>{actionLabels[review]}</strong>
            </p>
            <p>
              {review === "save"
                ? "RotaPress keeps the signing secret and starts receiving the updates you ticked. Nothing is brought in automatically."
                : review === "generate"
                  ? "RotaPress creates the address to paste into Luma. Updates start only after you save a signing secret."
                  : "RotaPress stops receiving updates. What was already received is kept. Pause or remove the webhook in Luma separately."}
            </p>
            <p>
              Nothing is sent to Luma and no event features change.
            </p>
            {problem && (
              <Notice>
                {problem}{" "}
                <button
                  className="inline-button"
                  disabled={busy}
                  onClick={() => {
                    setReview(undefined);
                    refresh();
                  }}
                >
                  Reload this page
                </button>
              </Notice>
            )}
            <label className="forms-check">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I understand this change to updates from Luma.
            </label>
            <button
              className="button button-accent"
              disabled={busy || !confirmed}
              onClick={save}
            >
              {busy ? "Saving…" : actionLabels[review]}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
