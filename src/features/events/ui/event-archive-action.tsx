"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/ui/dialog";
import { errorMessage, request } from "@/ui/api";
import { Icon } from "@/ui/icon";
import type { EventDraft, EventSummary } from "../event_schemas";

/** Event archival retains all records; the current service has no unarchive. */
export function EventArchiveAction({
  event,
  disabled = false,
  onArchived,
}: {
  event: EventSummary;
  disabled?: boolean;
  onArchived: (event: EventDraft) => void;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const next = await request<EventDraft>(
        `/api/admin/events/${event.id}/archive`,
        {
          method: "POST",
          body: JSON.stringify({ expectedVersion: event.version }),
        },
      );
      setReviewing(false);
      onArchived(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="action-item action-danger event-action-trigger"
        disabled={disabled}
        onClick={() => {
          setError("");
          setReviewing(true);
        }}
      >
        <Icon name="archive" />
        Archive event
      </button>
      {reviewing && (
        <ConfirmDialog
          title="Archive this event?"
          item={event.title}
          line="Its pages and registration close. It is kept under Archived, read-only, and cannot be restored."
          tone="danger"
          confirmLabel="Archive"
          busyLabel="Archiving…"
          busy={busy}
          problem={error || undefined}
          onCancel={() => setReviewing(false)}
          onConfirm={() => void confirm()}
        />
      )}
    </>
  );
}
