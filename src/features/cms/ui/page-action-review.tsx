"use client";

import Link from "next/link";
import type { PageRow } from "../cms_workspace_schemas";
import { ConfirmDialog } from "@/ui/dialog";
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
    <ConfirmDialog
      title={
        single
          ? `${single.publishedRevisionId && action === "publish" ? "Publish changes" : label}?`
          : `${label} ${items.length} ${noun}?`
      }
      item={single?.title}
      detail={address}
      line={consequence[action]}
      confirmLabel={label}
      busy={busy}
      problem={
        problem && (
          <>
            {problem}{" "}
            <button type="button" className="inline-button" onClick={onReset}>
              Clear selection and refresh
            </button>
          </>
        )
      }
      extra={
        single &&
        action === "publish" && (
          <Link
            className="button button-outline"
            href={`/admin/website/${single.id}/preview?locale=${single.locale}`}
            target="_blank"
          >
            Preview
          </Link>
        )
      }
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {!single && (
        <ul className="dialog-items">
          {items.map((row) => (
            <li key={row.id}>
              {row.title} · {row.locale.toUpperCase()}
            </li>
          ))}
        </ul>
      )}
    </ConfirmDialog>
  );
}
