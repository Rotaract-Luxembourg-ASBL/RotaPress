"use client";
import { useState } from "react";
import type { EventDraft } from "../event_schemas";
import { ConfirmDialog } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";
import { request, errorMessage } from "@/ui/api";

type Review = {
  expectedVersion: number;
  expectedConfirmed: number;
  cancelled: boolean;
  externalAuthority: boolean;
};
export function EventCancellationPanel({
  event,
  disabled,
  onSaved,
  compact = false,
}: {
  event: EventDraft;
  disabled: boolean;
  onSaved: (value: EventDraft) => void;
  compact?: boolean;
}) {
  const [review, setReview] = useState<Review>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (event.cancelled)
    return (
      <Notice kind="info">
        This event is cancelled. Its published pages show a cancellation notice,
        new participation is closed and confirmed bookings were cancelled.
        Content and response history are retained. Archive it to remove public
        access.
      </Notice>
    );
  if (event.archived || !event.capabilities.includes("events.cancel"))
    return null;
  async function load() {
    setBusy(true);
    setError(undefined);
    setConfirmed(false);
    try {
      setReview(
        await request<Review>(`/api/admin/events/${event.id}/cancellation`),
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (!review || !confirmed) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await request<EventDraft>(
        `/api/admin/events/${event.id}/cancellation`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedVersion: review.expectedVersion,
            expectedConfirmed: review.expectedConfirmed,
            confirmed: true,
          }),
        },
      );
      setReview(undefined);
      onSaved(next);
    } catch (cause) {
      setError(errorMessage(cause));
      setConfirmed(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className={compact ? "event-cancellation-action" : "panel form-stack"}
      aria-label="Event cancellation"
      aria-busy={busy}
    >
      {!compact && (
        <div>
          <h2>Cancel this event</h2>
          <p>
            Close participation while keeping the event's content and private
            records.
          </p>
        </div>
      )}
      {!review && error && <Notice>{error}</Notice>}
      <div>
        <button
          className="button button-outline event-action-trigger"
          disabled={disabled || busy}
          onClick={() => void load()}
        >
          Cancel event
        </button>
      </div>
      {review && (
        <ConfirmDialog
          title="Cancel this event?"
          item={event.title}
          detail={`${review.expectedConfirmed} confirmed ${review.expectedConfirmed === 1 ? "registration is" : "registrations are"} cancelled too`}
          line="Registration closes and its pages show a cancellation notice. This cannot be undone."
          confirmLabel="Cancel event"
          cancelLabel="Keep event"
          busyLabel="Cancelling…"
          tone="danger"
          busy={busy}
          disabled={!confirmed}
          problem={
            error && (
              <>
                {error}{" "}
                <button
                  className="inline-button"
                  disabled={busy}
                  onClick={() => void load()}
                >
                  Check again
                </button>
              </>
            )
          }
          onCancel={() => setReview(undefined)}
          onConfirm={() => void cancel()}
        >
          {review.externalAuthority && (
            <Notice kind="info">
              Cancel the event, bookings and refunds in Luma yourself.
            </Notice>
          )}
          <label className="dialog-check">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>I understand this cannot be undone.</span>
          </label>
          <details className="dialog-details">
            <summary>Details</summary>
            <p>
              Nobody is emailed and nothing is refunded: tell participants
              yourself. Content, responses, media and the team are kept. To run
              it again later, start from a copy of this event.
            </p>
          </details>
        </ConfirmDialog>
      )}
    </section>
  );
}
