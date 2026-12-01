"use client";

import Link from "next/link";
import type { PageRow } from "../cms_workspace_schemas";
import { Dialog } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";
import { pageAddress, type PageAction } from "./page-collection-row";

export const pageActionLabels: Record<PageAction, string> = {
  publish: "Publish",
  unpublish: "Unpublish",
  archive: "Archive",
  "restore-archived": "Restore from archive",
};

/** One line: what happens for visitors, and what is kept. */
const consequence: Record<PageAction, string> = {
  publish: "Visitors will see the latest saved version.",
  unpublish: "Visitors will no longer see it. Your draft is kept.",
  archive: "It leaves the website. You can restore it from Archived.",
  "restore-archived": "It comes back as a private draft.",
};

/** A short confirmation before pages change on the website. */
export function PageActionReview({
  action,
  items,
  noun,
  busy,
  problem,
  onCancel,
  onConfirm,
  onReset,
}: {
  action: PageAction;
  items: PageRow[];
  noun: string;
  busy: boolean;
  problem?: string;
  onCancel: () => void;
  onConfirm: () => void;
  onReset: () => void;
}) {
  const single = items.length === 1 ? items[0] : undefined;
  const label = pageActionLabels[action];
  const address = single && pageAddress(single);
  return (
    <Dialog
      title={
        single
          ? `${single.publishedRevisionId && action === "publish" ? "Publish changes" : label}?`
          : `${label} ${items.length} ${noun}`
      }
      onClose={onCancel}
      canClose={() => !busy}
    >
      <div className="page-action-review">
        {problem && (
          <Notice>
            {problem}{" "}
            <button type="button" onClick={onReset}>
              Clear selection and refresh
            </button>
          </Notice>
        )}
        {single ? (
          <p className="page-review-subject">
            <strong>{single.title}</strong>
            {address && <span>{address}</span>}
          </p>
        ) : (
          <ul className="page-review-list">
            {items.map((row) => (
              <li key={row.id}>
                {row.title} · {row.locale.toUpperCase()}
              </li>
            ))}
          </ul>
        )}
        <p className="muted">{consequence[action]}</p>
        <div className="form-actions">
          {single && action === "publish" && (
            <Link
              className="button button-outline"
              href={`/admin/website/${single.id}/preview?locale=${single.locale}`}
              target="_blank"
            >
              Preview
            </Link>
          )}
          <button
            className="button button-outline"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            className="button button-accent"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "Working…" : label}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
