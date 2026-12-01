"use client";

import { useResource } from "@/ui/api";
import { isSitePart, type RevisionDto } from "../cms_schemas";
import type { EditorDocument } from "./use-editor-document";
import { EditorDialog } from "./editor-panels";
import { blockChanges } from "./editor-change-comparison";

const changeWords = {
  added: "new",
  removed: "removed",
  moved: "moved",
  changed: "changed",
} as const;

/** The id of the Preview button the review can open; see EditorToolbar. */
export const editorPreviewTriggerId = "editor-preview-changes";

/**
 * A short confirmation before a page changes for visitors, with the blocks
 * that differ from the public version. Confirming saves open changes as the
 * draft and publishes that saved draft.
 */
export function EditorPublishReview({
  document: doc,
  close,
}: {
  document: EditorDocument;
  close: () => void;
}) {
  const { detail, metadata } = doc;
  const thing = isSitePart(detail.kind)
    ? `shared ${detail.kind}`
    : detail.kind === "section"
      ? "section"
      : "page";
  const update = Boolean(detail.publishedRevisionId);
  const published = useResource<{ revision: RevisionDto }>(
    detail.publishedRevisionId
      ? `/api/admin/cms/content/${detail.id}/revisions/${detail.publishedRevisionId}?locale=${detail.locale}`
      : null,
  );
  const live =
    published.data?.revision.id === detail.publishedRevisionId
      ? published.data.revision
      : undefined;
  const changes = live
    ? [
        ...[
          live.title !== metadata.title && "Title",
          live.slug !== metadata.slug && "Address",
          live.description !== metadata.description && "Description",
          live.socialImageId !== metadata.socialImageId && "Sharing image",
        ]
          .filter((item): item is string => Boolean(item))
          .map((title) => ({ id: title, title, kind: "changed" as const })),
        ...blockChanges(doc.data.content, live.data.content),
      ]
    : [];
  const uses = detail.affectedPages.length;
  return (
    <EditorDialog
      title={`${update ? "Update" : "Publish"} this ${thing}?`}
      close={close}
    >
      <div className="editor-publish-review">
        <p className="editor-publish-subject">
          <strong>{metadata.title || "Untitled page"}</strong>
          {detail.kind === "page" && (
            <span>
              /pages/{detail.locale}/{metadata.slug}
            </span>
          )}
        </p>
        <p className="editor-publish-line">
          {detail.kind === "page"
            ? "Visitors will see it as it is in the editor now."
            : uses
              ? `The ${uses} published ${uses === 1 ? "page that uses" : "pages that use"} it will show this version.`
              : "No published page uses it yet."}
        </p>
        {changes.length > 0 && (
          <ul className="editor-publish-changes" aria-label="What changes">
            {changes.slice(0, 6).map((item) => (
              <li key={item.id} data-kind={item.kind}>
                {item.title} {changeWords[item.kind]}
              </li>
            ))}
            {changes.length > 6 && <li>+{changes.length - 6} more</li>}
          </ul>
        )}
        <div className="editor-publish-actions">
          <button
            type="button"
            className="button button-outline"
            onClick={() => {
              close();
              requestAnimationFrame(() =>
                document.getElementById(editorPreviewTriggerId)?.click(),
              );
            }}
          >
            Preview
          </button>
          <button
            type="button"
            className="button button-outline"
            onClick={close}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-accent"
            onClick={() => {
              close();
              void doc.publish();
            }}
          >
            {update ? "Update" : "Publish"}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
}
