"use client";

import Link from "next/link";
import type { PageRow } from "../cms_workspace_schemas";
import { ContentStatus, contentStatus } from "@/ui/content-status";
import { StatusBadge } from "@/ui/collection";
import { ActionsMenu } from "@/ui/actions-menu";
import { Icon } from "@/ui/icon";

export type PageAction =
  "publish" | "unpublish" | "archive" | "restore-archived";

/** Where visitors open a published page. Reusable sections have no address. */
export function pageAddress(row: Pick<PageRow, "kind" | "locale" | "slug">) {
  return row.kind === "page" ? `/pages/${row.locale}/${row.slug}` : null;
}

function EditedOn({ value, by }: { value: string; by?: string | null }) {
  const date = new Date(value);
  return (
    <span className="page-row-edited">
      <span className="page-row-label">Last edited</span>
      <time dateTime={value}>
        {date.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        })}
        ,{" "}
        {date.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
        })}
      </time>
      {by && <span className="page-row-editor">by {by}</span>}
    </span>
  );
}

/** One page: what it is, what visitors see, and the actions that fit its state. */
export function PageCollectionRow({
  row,
  selected,
  busy,
  canPublish,
  inMenu,
  editorHref,
  canLeave,
  onSelect,
  onQuickEdit,
  onDuplicate,
  onReview,
}: {
  row: PageRow;
  selected: boolean;
  busy: boolean;
  canPublish: boolean;
  inMenu: boolean;
  editorHref: string;
  canLeave: () => boolean;
  onSelect: () => void;
  onQuickEdit: () => void;
  onDuplicate: () => void;
  onReview: (action: PageAction) => void;
}) {
  const status = contentStatus(row).key;
  const address = pageAddress(row);
  const live = Boolean(row.publishedRevisionId) && !row.archived;
  const preview = `/admin/website/${row.id}/preview?locale=${row.locale}`;
  const guard = (event: { preventDefault: () => void }) => {
    if (!canLeave()) event.preventDefault();
  };
  // A dialog follows: close the menu so it does not stay open behind it.
  const choose =
    (run: () => void) => (event: { currentTarget: HTMLElement }) => {
      event.currentTarget.closest("details")?.removeAttribute("open");
      run();
    };
  return (
    <li
      className={
        selected ? "page-workspace-row is-selected" : "page-workspace-row"
      }
    >
      <input
        type="checkbox"
        aria-label={`Select ${row.title}`}
        checked={selected}
        onChange={onSelect}
        disabled={busy}
      />
      <div className="page-workspace-identity">
        <span className="page-row-title">
          <Link href={editorHref} onNavigate={guard}>
            {row.title}
          </Link>
          {row.isHomepage && <StatusBadge>Homepage</StatusBadge>}
          {inMenu && <StatusBadge>In menu</StatusBadge>}
        </span>
        <span className="small muted">
          {row.parentId
            ? `Under ${row.parentTitle || "a page in another language"} · `
            : ""}
          {address && live ? (
            <a
              href={address}
              target="_blank"
              rel="noreferrer"
              title="Open the page visitors see"
            >
              {address}
            </a>
          ) : (
            (address ?? "Used inside pages")
          )}
        </span>
      </div>
      <ContentStatus item={row} />
      <EditedOn value={row.updatedAt} by={row.updatedBy} />
      <div className="cms-actions">
        <Link
          className="button button-outline button-small"
          href={editorHref}
          onNavigate={guard}
        >
          Edit
        </Link>
        {!row.archived &&
          (address && live ? (
            <a
              className="button button-outline button-small"
              href={address}
              target="_blank"
              rel="noreferrer"
              aria-label={`View ${row.title} on the website`}
            >
              View <Icon name="external" width="14" height="14" />
            </a>
          ) : (
            <Link
              className="button button-outline button-small"
              href={preview}
              target="_blank"
              aria-label={`Preview ${row.title}`}
            >
              Preview <Icon name="external" width="14" height="14" />
            </Link>
          ))}
        <ActionsMenu label={`Actions for ${row.title}`} disabled={busy}>
          {canPublish && (status === "draft" || status === "changes") && (
            <button onClick={choose(() => onReview("publish"))}>
              {status === "draft" ? "Publish" : "Publish changes"}
            </button>
          )}
          {status === "changes" && (
            <Link href={preview} target="_blank">
              Preview changes
            </Link>
          )}
          {!row.archived && (
            <button onClick={choose(onQuickEdit)}>Quick edit</button>
          )}
          <button onClick={onDuplicate}>Duplicate</button>
          {canPublish && live && (
            <button onClick={choose(() => onReview("unpublish"))}>
              Unpublish
            </button>
          )}
          {canPublish && !row.archived && (
            <button onClick={choose(() => onReview("archive"))}>Archive</button>
          )}
          {canPublish && row.archived && (
            <button onClick={choose(() => onReview("restore-archived"))}>
              Restore from archive
            </button>
          )}
        </ActionsMenu>
      </div>
    </li>
  );
}
