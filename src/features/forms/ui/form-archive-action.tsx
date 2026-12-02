"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/ui/dialog";
import { errorMessage, request } from "@/ui/api";
import { Notice } from "@/ui/primitives";
import { ActionsMenu } from "@/ui/actions-menu";
import { Icon } from "@/ui/icon";
import { useCurrentUser } from "@/ui/admin-shell";
import { FormDeleteDialog } from "./form-delete-dialog";
import type { FormDto } from "../form_types";

export function formArchiveMessage(form: FormDto) {
  return form.archived
    ? "Form archived. Existing responses are retained."
    : "Form restored as a draft. Publish it when ready.";
}

/** Removal is the existing reversible archive operation, with explicit impact. */
export function FormArchiveAction({
  form,
  disabled = false,
  onChanged,
  onDeleted,
}: {
  form: FormDto;
  disabled?: boolean;
  onChanged: (form: FormDto) => void;
  onDeleted?: () => void;
}) {
  const user = useCurrentUser();
  const router = useRouter();
  const [copying, setCopying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = form.archived ? "Restore form" : "Archive form";
  const canDelete = form.event
    ? form.event.canReadSubmissions
    : user.capabilities.includes("submissions.manage");
  if (form.event && !form.event.canPublish) return null;

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const next = await request<FormDto>(
        `/api/admin/forms/${form.id}/archive`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: form.draftRevision,
            archived: !form.archived,
          }),
        },
      );
      setReviewing(false);
      onChanged(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ActionsMenu
        label={`Actions for ${form.draft.title}`}
        disabled={disabled}
      >
        <button
          type="button"
          className="action-item"
          disabled={disabled || copying}
          onClick={async () => {
            setCopying(true);
            setError("");
            try {
              const next = await request<FormDto>(
                `/api/admin/forms/${form.id}/duplicate`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    expectedRevision: form.draftRevision,
                  }),
                },
              );
              router.push(`/admin/forms/${next.id}`);
            } catch (cause) {
              setError(errorMessage(cause));
            } finally {
              setCopying(false);
            }
          }}
        >
          <Icon name="duplicate" />
          {copying ? "Duplicating…" : "Duplicate form"}
        </button>
        <button
          type="button"
          className={
            form.archived ? "action-item" : "action-item action-danger"
          }
          disabled={disabled}
          onClick={() => {
            setError("");
            setReviewing(true);
          }}
        >
          <Icon name={form.archived ? "undo" : "archive"} />
          {label}
        </button>
        {form.archived && canDelete && onDeleted && (
          <button
            type="button"
            className="action-item action-danger"
            disabled={disabled}
            onClick={() => setDeleting(true)}
          >
            <Icon name="trash" />
            Delete permanently
          </button>
        )}
      </ActionsMenu>
      {error && !reviewing && <Notice>{error}</Notice>}
      {deleting && onDeleted && (
        <FormDeleteDialog
          formId={form.id}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            onDeleted();
          }}
        />
      )}
      {reviewing && (
        <ConfirmDialog
          title={form.archived ? "Restore this form?" : "Archive this form?"}
          item={form.draft.title}
          line={
            form.archived
              ? "It comes back as a draft. Publish it to accept responses again."
              : form.kind === "registration"
                ? "It stops taking responses and bookings. Everything is kept under Archived."
                : "It stops taking responses. Everything is kept under Archived."
          }
          confirmLabel={form.archived ? "Restore" : "Archive"}
          busyLabel="Saving…"
          busy={busy}
          problem={error || undefined}
          onCancel={() => setReviewing(false)}
          onConfirm={() => void confirm()}
        />
      )}
    </>
  );
}
