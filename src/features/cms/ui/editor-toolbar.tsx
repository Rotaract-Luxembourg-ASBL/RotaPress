"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { EditorDocument } from "./use-editor-document";
import type { EditorDialogName } from "./editor-panels";
import { Icon as EditorIcon } from "@/ui/icon";
import { useEditorPuck } from "./editor-blocks";
import { isSitePart } from "../cms_schemas";
import { UnsavedPreview } from "./unsaved-preview";
import { editorEventTarget, observeEditorDocuments } from "./editor-documents";
import { useCollectionReturn } from "@/ui/collection-return";
import { editorPreviewTriggerId } from "./editor-publish-review";

export function EditorToolbar({
  document: doc,
  canPublish,
  panel,
  togglePanel,
  openPageSettings,
  openDialog,
}: {
  document: EditorDocument;
  canPublish: boolean;
  panel: "blocks" | "outline" | null;
  togglePanel: (panel: "blocks" | "outline") => void;
  openPageSettings: (focusTitle?: boolean) => void;
  openDialog: (name: EditorDialogName) => void;
}) {
  const dispatch = useEditorPuck((state) => state.dispatch);
  const collectionReturn = useCollectionReturn("/admin/website");
  const history = doc.history;
  const menu = useRef<HTMLDetailsElement>(null);
  const shared = isSitePart(doc.detail.kind);
  const settingsLabel = shared
    ? "Site part settings"
    : doc.detail.kind === "section"
      ? "Section settings"
      : "Page settings";
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const target = editorEventTarget(event);
      if (target && menu.current && !menu.current.contains(target))
        menu.current.open = false;
    };
    return observeEditorDocuments((surface) => {
      surface.addEventListener("pointerdown", dismiss);
      return () => surface.removeEventListener("pointerdown", dismiss);
    });
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      // Capture before Puck's global shortcuts, which use its debounced history.
      event.stopImmediatePropagation();
      if (
        !doc.isLocked() &&
        (document.querySelector("dialog[open]") ||
          editorEventTarget(event)?.closest("#editor-page-panel"))
      )
        return; // Keep native text undo in document metadata and dialogs.
      event.preventDefault();
      if (!doc.isLocked())
        history.step(key === "y" || event.shiftKey ? 1 : -1, dispatch);
    };
    return observeEditorDocuments((surface) => {
      surface.addEventListener("keydown", shortcut, true);
      return () => surface.removeEventListener("keydown", shortcut, true);
    });
  }, [dispatch, doc, history]);
  const currentIsPublished =
    doc.detail.publishedRevisionId === doc.detail.draft.id;
  // Two questions at a glance: is my work saved, and what do visitors see?
  const saveState = doc.busy
    ? "working"
    : doc.dirty
      ? "dirty"
      : doc.readOnly
        ? "locked"
        : "saved";
  const saveText = {
    working:
      doc.activity === "saving"
        ? "Saving…"
        : doc.activity === "publishing"
          ? "Publishing…"
          : "Working…",
    dirty: "Unsaved changes",
    locked: "Archived · Read-only",
    saved: "Saved",
  }[saveState];
  const publicText = currentIsPublished
    ? "Published"
    : doc.detail.publishedRevisionId
      ? "Changes not published"
      : "Draft";
  const language = { en: "English", fr: "French", lb: "Luxembourgish" }[
    doc.detail.locale
  ];
  function dialog(name: EditorDialogName) {
    if (menu.current) menu.current.open = false;
    openDialog(name);
  }
  return (
    <header
      className="editor-toolbar"
      aria-label={
        isSitePart(doc.detail.kind)
          ? "Shared site part editing toolbar"
          : "Page editing toolbar"
      }
    >
      <div className="editor-toolbar-navigation">
        <Link
          href={
            collectionReturn !== "/admin/website"
              ? collectionReturn
              : isSitePart(doc.detail.kind)
                ? "/admin/website?tab=parts"
                : "/admin/website?tab=pages"
          }
          className="editor-back"
          aria-label="Back to Website"
          title="Back to Website"
          onClick={(event) => {
            if (
              doc.dirty &&
              !window.confirm("Leave this editor and discard unsaved changes?")
            )
              event.preventDefault();
          }}
        >
          <EditorIcon name="back" />
        </Link>
        <button
          className="editor-icon-button editor-add-button"
          aria-label="Add blocks"
          id="editor-open-library"
          title="Add a block to the page"
          aria-pressed={panel === "blocks"}
          disabled={doc.busy || doc.readOnly}
          onClick={() => togglePanel("blocks")}
        >
          <EditorIcon name="plus" />
          <span className="editor-add-label">Add block</span>
        </button>
        <button
          className="editor-icon-button"
          aria-label="List view"
          id="editor-open-outline"
          title="List of the blocks on this page"
          aria-pressed={panel === "outline"}
          onClick={() => togglePanel("outline")}
        >
          <EditorIcon name="outline" />
        </button>
        <span className="editor-toolbar-divider" />
        <button
          className="editor-icon-button editor-history-button"
          title="Undo (Ctrl / ⌘ + Z)"
          aria-label="Undo block edit"
          disabled={doc.busy || !history.hasPast || doc.readOnly}
          onClick={() => {
            if (!doc.isLocked()) history.step(-1, dispatch);
          }}
        >
          <EditorIcon name="undo" />
        </button>
        <button
          className="editor-icon-button editor-history-button"
          title="Redo (Ctrl / ⌘ + Shift + Z)"
          aria-label="Redo block edit"
          disabled={doc.busy || !history.hasFuture || doc.readOnly}
          onClick={() => {
            if (!doc.isLocked()) history.step(1, dispatch);
          }}
        >
          <EditorIcon name="redo" />
        </button>
      </div>
      <div className="editor-document-label">
        <h1>
          <button
            className="editor-document-name"
            onClick={() => openPageSettings(true)}
            aria-label={
              shared ? "Edit shared part name" : "Edit page name and title"
            }
            title={
              shared ? "Edit shared part name" : "Edit page name and title"
            }
          >
            <span>{doc.metadata.title || "Untitled page"}</span>
            <EditorIcon name="edit" width="14" height="14" />
          </button>
        </h1>
        <span
          className="editor-save-state"
          data-state={saveState}
          role="status"
        >
          <span className="editor-save-dot" aria-hidden="true" />
          {saveText}
          {saveState === "saved" && ` · ${publicText}`}
          <span className="editor-save-context">
            {saveState === "dirty" &&
              doc.checkpoint.status &&
              ` · ${doc.checkpoint.status}`}
            {isSitePart(doc.detail.kind) && ` · Shared ${doc.detail.kind}`}
            {` · ${language}`}
          </span>
        </span>
      </div>
      <div className="editor-toolbar-actions">
        <UnsavedPreview
          triggerId={editorPreviewTriggerId}
          compositionEndpoint={
            !doc.detail.event
              ? `/api/admin/cms/content/${doc.detail.id}/preview-composition`
              : undefined
          }
          endpoint={`/api/admin/cms/content/${doc.detail.id}/preview`}
          disabled={doc.readOnly || doc.busy}
          payload={{
            locale: doc.detail.locale,
            expectedRevisionId: doc.detail.draft.id,
            title: doc.metadata.title,
            slug: doc.metadata.slug,
            description: doc.metadata.description,
            socialImageId: doc.metadata.socialImageId,
            data: {
              root: doc.metadata.data.root,
              content: doc.data.content,
            },
          }}
        />
        <button
          className="button button-outline button-small editor-save"
          title="Save draft (Ctrl / ⌘ + S)"
          disabled={doc.busy || doc.readOnly}
          onClick={doc.save}
        >
          Save draft
        </button>
        {canPublish && (
          <button
            className="button button-accent button-small editor-publish"
            title={
              !doc.dirty && currentIsPublished
                ? "Visitors already see this version"
                : doc.detail.publishedRevisionId
                  ? "Update what visitors see"
                  : "Make this visible to visitors"
            }
            disabled={
              doc.busy || doc.readOnly || (!doc.dirty && currentIsPublished)
            }
            onClick={() => dialog("publish")}
          >
            {doc.detail.publishedRevisionId ? "Update" : "Publish"}
          </button>
        )}
        <button
          className="button button-outline button-small editor-page-settings-button"
          id="editor-open-page-settings"
          aria-label={settingsLabel}
          title={settingsLabel}
          aria-controls="editor-page-panel"
          onClick={() => openPageSettings()}
        >
          <EditorIcon name="settings" />
          <span className="editor-page-settings-label">{settingsLabel}</span>
        </button>
        <details
          ref={menu}
          className="editor-more"
          onKeyDown={(event) => {
            if (event.key === "Escape" && menu.current) {
              menu.current.open = false;
              menu.current.querySelector("summary")?.focus();
            }
          }}
        >
          <summary
            aria-label={
              isSitePart(doc.detail.kind)
                ? "More shared part actions"
                : "More page actions"
            }
            title="More actions"
          >
            <EditorIcon name="more" />
          </summary>
          <div className="editor-more-popover">
            <span className="editor-menu-label">
              {isSitePart(doc.detail.kind)
                ? "SHARED SITE PART"
                : "PAGE ACTIONS"}
            </span>
            <button onClick={() => dialog("revisions")}>
              Revision history
            </button>
            <Link
              href={`/admin/website/${doc.detail.id}/preview?locale=${doc.detail.locale}`}
              target="_blank"
              onClick={() => {
                if (menu.current) menu.current.open = false;
              }}
            >
              Preview saved draft ↗
            </Link>
            <button onClick={() => dialog("schedule")}>
              Scheduled publication
            </button>
            {!isSitePart(doc.detail.kind) && (
              <button onClick={() => dialog("duplicate")}>
                Duplicate page
              </button>
            )}
            <button onClick={() => dialog("locale")} disabled={doc.readOnly}>
              Add a language
            </button>
            <button onClick={() => dialog("help")}>
              Editing help & shortcuts
            </button>
            {canPublish && doc.detail.publishedRevisionId && (
              <button
                disabled={doc.busy || doc.dirty || doc.readOnly}
                onClick={() => {
                  if (menu.current) menu.current.open = false;
                  void doc.operation("unpublish");
                }}
              >
                Unpublish
              </button>
            )}
            {canPublish && !doc.readOnly && (
              <button
                className="editor-danger"
                disabled={doc.busy || doc.dirty}
                onClick={() => {
                  if (menu.current) menu.current.open = false;
                  void doc.operation("archive");
                }}
              >
                {shared
                  ? "Archive this site part"
                  : doc.detail.kind === "section"
                    ? "Archive section"
                    : "Archive page"}
              </button>
            )}
          </div>
        </details>
      </div>
    </header>
  );
}
