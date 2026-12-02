"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/ui/dialog";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import type { FormDeletionReview } from "../form_types";

export function FormDeleteDialog({
  formId,
  onClose,
  onDeleted,
}: {
  formId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { data, error, refresh } = useResource<FormDeletionReview>(
    `/api/admin/forms/${formId}/deletion`,
  );
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");

  async function remove() {
    if (!data || !confirmed || data.blockedReason) return;
    setBusy(true);
    setFailure("");
    try {
      await request(`/api/admin/forms/${formId}`, {
        method: "DELETE",
        body: JSON.stringify({
          expectedRevision: data.revision,
          expectedResponses: data.responses,
          confirmed: true,
        }),
      });
      onDeleted();
    } catch (cause) {
      setFailure(errorMessage(cause));
      setBusy(false);
    }
  }

  const counts = data
    ? `${data.responses} response${data.responses === 1 ? "" : "s"} and ${data.versions} published version${data.versions === 1 ? "" : "s"}`
    : "";
  return (
    <ConfirmDialog
      title="Delete this form for good?"
      item={data?.title}
      line={
        data && !data.blockedReason
          ? `Its ${counts} are deleted too. This cannot be undone.`
          : undefined
      }
      confirmLabel="Delete permanently"
      cancelLabel="Keep archived"
      busyLabel="Deleting…"
      tone="danger"
      busy={busy}
      disabled={!data || Boolean(data.blockedReason) || !confirmed}
      problem={failure || data?.blockedReason || undefined}
      onCancel={onClose}
      onConfirm={() => void remove()}
    >
      {!data && !error && <Loading />}
      {error && (
        <Notice>
          {error}{" "}
          <button type="button" className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {data && !data.blockedReason && (
        <label className="dialog-check">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>I understand this cannot be undone.</span>
        </label>
      )}
    </ConfirmDialog>
  );
}
