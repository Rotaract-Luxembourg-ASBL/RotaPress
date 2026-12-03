"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import { MediaPickerScope } from "@/ui/media-picker-scope";
import { Icon } from "@/ui/icon";
import {
  cmsDataSchema,
  type Block,
  type CmsDetail,
  type CmsData,
} from "@/features/cms/cms_schemas";
import { puckConfig } from "@/features/cms/ui/puck-config";
import {
  EventEditorScope,
  useRefreshOnFocus,
} from "@/features/cms/ui/event-editor-scope";
import { EditorLocale } from "@/features/cms/ui/event-collection-editor";
import { UnsavedPreview } from "@/features/cms/ui/unsaved-preview";
import { eventBlockTypes, type EventModuleState } from "../event_modules";
import { defaultEventDesign } from "../event_design";
import { eventSectionAnchor } from "../event_sections";
import { mergeEventLayout } from "../event_layout_recipes";
import type { EventLayoutId } from "../event_layouts";
import type { EventDraft } from "../event_schemas";
import { EventPageAppearance } from "./event-page-appearance";
import { useEventPageDocument } from "./use-event-page-document";
import { EventSectionList } from "./event-section-list";
import { EventSectionEditor } from "./event-section-editor";
import { EventSectionLibrary } from "./event-section-library";
import { EventPageSettings } from "./event-page-settings";
import { EventLayoutPicker } from "./event-layout-picker";

const besideQuery = "(min-width: 1100px)";
function watchWidth(notify: () => void) {
  const query = window.matchMedia(besideQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
/** Whether there is room for the live preview beside the editor. */
const useRoomBeside = () =>
  useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(besideQuery).matches,
    () => true,
  );

function EventPageForm({
  initial,
  locked,
  active,
  onDirtyChange,
  onEventSaved,
}: {
  initial: CmsDetail;
  locked: boolean;
  active: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onEventSaved?: (event: EventDraft) => void;
}) {
  const doc = useEventPageDocument(initial, onEventSaved);
  const event = initial.event!;
  const [tab, setTab] = useState("content");
  // The section being edited; empty while the list of sections shows.
  const [panel, setPanel] = useState("");
  const [adding, setAdding] = useState(false);
  const [choosingLayout, setChoosingLayout] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [fullPreview, setFullPreview] = useState(false);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [undo, setUndo] = useState<{
    data: CmsData;
    what: "layout" | "section";
  }>();
  const beside = useRoomBeside();
  const backButton = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focus = useRef<{ to: "editor" | "row"; id: string } | null>(null);
  const {
    data: workspace,
    refresh,
    error: workspaceError,
  } = useResource<{ modules: EventModuleState[] }>(
    `/api/admin/events/${event.id}/website`,
  );
  useRefreshOnFocus(refresh);
  useEffect(() => {
    onDirtyChange?.(doc.dirty);
  }, [doc.dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const blocks = doc.draft.data.content;
  const hidden = doc.draft.data.root.props.eventHiddenSections ?? [];
  const selected = blocks.find((block) => block.props.id === panel);
  const disabled = locked || doc.busy || doc.readOnly;
  const full = blocks.length >= 80;
  const layouts = event.moduleKey === "website";
  // Opening a section or returning to the list replaces what held the focus.
  useEffect(() => {
    const wanted = focus.current;
    if (!wanted) return;
    focus.current = null;
    (wanted.to === "editor"
      ? backButton.current
      : document.querySelector<HTMLElement>(
          `[data-section="${CSS.escape(wanted.id)}"] .event-section-open`,
        )
    )?.focus({ preventScroll: true });
  }, [panel, blocks.length]);
  const updateData = (data: CmsData) => {
    setUndo(undefined);
    doc.change({ ...doc.draft, data });
  };
  const enabled = (key: string) =>
    workspace?.modules.some(
      (module) => module.key === key && module.state === "enabled",
    );
  const available = (
    Object.keys(puckConfig.components) as Block["type"][]
  ).filter(
    (type) =>
      eventBlockTypes[event.moduleKey].includes(type) &&
      (type !== "Form" || enabled("forms")) &&
      (type !== "EventRegistration" || enabled("registration")) &&
      (!["EventPrizes", "EventWinners"].includes(type) || enabled("prizes")),
  );
  /** Bring the start of the editor back when it has scrolled out of view. */
  const toTop = () =>
    requestAnimationFrame(() => {
      const editor = grid.current;
      const scroller = editor?.closest(".event-studio-content");
      if (!editor || !scroller) return;
      const start =
        scroller.getBoundingClientRect().top +
        parseFloat(getComputedStyle(editor).scrollMarginTop);
      if (editor.getBoundingClientRect().top < start)
        editor.scrollIntoView({ block: "start" });
    });
  function select(id: string, moveFocus = true) {
    if (moveFocus) focus.current = { to: "editor", id };
    setPanel(id);
    setTab("content");
    toTop();
  }
  function showList(row = panel) {
    focus.current = { to: "row", id: row };
    setPanel("");
    setTab("content");
    toTop();
  }
  function add(type: Block["type"], category?: "partner" | "sponsor" | "team") {
    const block = cmsDataSchema.parse({
      root: { props: {} },
      content: [
        {
          type,
          props: {
            ...structuredClone(puckConfig.components[type].defaultProps),
            id: crypto.randomUUID(),
          },
        },
      ],
    }).content[0];
    if (block.type === "PartnerCollection" && category)
      Object.assign(block.props, {
        category,
        selectionMode: "selected",
        title:
          category === "team"
            ? "Meet the team"
            : category === "sponsor"
              ? "Our sponsors"
              : "Our partners",
        presentation: category === "sponsor" ? "logos" : "cards",
      });
    const content = [...blocks];
    const footer = content.findIndex((item) => item.type === "EventFooter");
    content.splice(
      footer >= 0 && type !== "EventFooter" ? footer : content.length,
      0,
      block,
    );
    updateData({ ...doc.draft.data, content });
    select(block.props.id);
    setAdding(false);
  }
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= blocks.length) return;
    const content = [...blocks];
    content.splice(to, 0, ...content.splice(from, 1));
    updateData({ ...doc.draft.data, content });
  }
  function toggle(id: string, visible: boolean) {
    const ids = hidden.filter((value) => value !== id);
    updateData({
      ...doc.draft.data,
      root: {
        props: {
          ...doc.draft.data.root.props,
          eventHiddenSections: visible ? ids : [...ids, id],
        },
      },
    });
  }
  function remove(id: string) {
    const index = blocks.findIndex((block) => block.props.id === id);
    if (index < 0) return;
    const content = blocks.filter((block) => block.props.id !== id);
    updateData({
      ...doc.draft.data,
      content,
      root: {
        props: {
          ...doc.draft.data.root.props,
          eventHiddenSections: hidden.filter((value) => value !== id),
        },
      },
    });
    setUndo({ data: doc.draft.data, what: "section" });
    showList(content[Math.min(index, content.length - 1)]?.props.id ?? "");
  }
  function duplicate(id: string) {
    const index = blocks.findIndex((block) => block.props.id === id);
    if (index < 0 || full) return;
    const block = structuredClone(blocks[index]);
    block.props.id = crypto.randomUUID();
    const content = [...blocks];
    content.splice(index + 1, 0, block);
    updateData({ ...doc.draft.data, content });
    if (panel) select(block.props.id);
    else focus.current = { to: "row", id: block.props.id };
  }
  function applyLayout(id: EventLayoutId) {
    updateData(mergeEventLayout(doc.draft.data, id));
    setUndo({ data: doc.draft.data, what: "layout" });
    showList("");
    setAdding(false);
    setChoosingLayout(false);
  }
  return (
    <MediaPickerScope value={event.id}>
      <EventEditorScope value={event}>
        <EditorLocale value={initial.locale}>
          <div className="event-page-designer" aria-label="Design event page">
            <div className="event-designer-toolbar">
              <div role="status">
                <strong>
                  {doc.dirty
                    ? "Unsaved page changes"
                    : doc.detail.publishedRevisionId === doc.detail.draft.id
                      ? "Matches published page"
                      : "Draft saved"}
                </strong>
              </div>
              <div className="event-inline-actions">
                <button
                  type="button"
                  className="button button-outline"
                  disabled={disabled}
                  onClick={() => setFullPreview(true)}
                >
                  Preview changes
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  disabled={disabled || !doc.dirty}
                  onClick={() => void doc.save()}
                >
                  {doc.busy ? "Saving…" : "Save draft"}
                </button>
                {event.canPublish && (
                  <button
                    type="button"
                    className="button button-accent"
                    disabled={disabled}
                    onClick={() => void doc.publish()}
                  >
                    Publish changes
                  </button>
                )}
              </div>
            </div>
            <div className="event-designer-bar">
              <nav
                className="event-designer-tabs"
                aria-label="Page design tools"
              >
                {[
                  ["content", "Content"],
                  ["appearance", "Theme & appearance"],
                  ["settings", "Page settings"],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-current={tab === id ? "page" : undefined}
                    onClick={() =>
                      id === "content" && tab === id ? showList() : setTab(id)
                    }
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <div className="event-designer-tools">
                {tab === "content" && (
                  <button
                    type="button"
                    className="button button-outline button-small"
                    disabled={disabled}
                    onClick={() => setAdding(true)}
                  >
                    <Icon name="plus" />
                    Add section
                  </button>
                )}
                {layouts && tab !== "settings" && (
                  <button
                    type="button"
                    className="button button-outline button-small"
                    disabled={disabled || blocks.length > 70}
                    onClick={() => setChoosingLayout(true)}
                  >
                    Choose a layout
                  </button>
                )}
                <button
                  type="button"
                  className="event-preview-toggle"
                  aria-pressed={showPreview}
                  onClick={() => setShowPreview((value) => !value)}
                >
                  <Icon name="desktop" />
                  {showPreview ? "Hide live preview" : "Show live preview"}
                </button>
              </div>
            </div>
            {(doc.error || workspaceError) && (
              <Notice>
                {doc.error || workspaceError}
                {workspaceError && (
                  <button className="inline-button" onClick={refresh}>
                    Try again
                  </button>
                )}
              </Notice>
            )}
            {doc.message && <Notice kind="success">{doc.message}</Notice>}
            {doc.readOnly && (
              <Notice>
                {event.readOnlyReason ||
                  "This page is archived and cannot be edited."}
              </Notice>
            )}
            {undo && (
              <div className="event-builder-undo" role="status">
                {undo.what === "layout"
                  ? "Page layout changed."
                  : "Section removed."}{" "}
                <button
                  type="button"
                  className="inline-button"
                  disabled={disabled}
                  onClick={() => {
                    updateData(undo.data);
                    setUndo(undefined);
                  }}
                >
                  {undo.what === "layout" ? "Undo layout change" : "Undo"}
                </button>
              </div>
            )}
            <div
              ref={grid}
              className={`event-builder-grid${showPreview && beside ? " with-preview" : ""}`}
            >
              <fieldset className="event-page-fieldset" disabled={disabled}>
                {tab === "content" &&
                  (selected ? (
                    <EventSectionEditor
                      eventId={event.id}
                      data={doc.draft.data}
                      block={selected}
                      disabled={disabled}
                      full={full}
                      backButton={backButton}
                      back={() => showList()}
                      select={(id) => select(id, false)}
                      toggle={toggle}
                      duplicate={duplicate}
                      remove={remove}
                      change={updateData}
                      refreshPreview={() =>
                        setPreviewVersion((value) => value + 1)
                      }
                    />
                  ) : blocks.length ? (
                    <EventSectionList
                      data={doc.draft.data}
                      disabled={disabled}
                      full={full}
                      select={select}
                      move={move}
                      toggle={toggle}
                      duplicate={duplicate}
                      remove={remove}
                    />
                  ) : (
                    <section className="event-page-panel event-builder-empty">
                      <Icon name="website" />
                      <h2>Make this event your own</h2>
                      <p>
                        Start with a complete event layout or add your first
                        section.
                      </p>
                      <button
                        type="button"
                        className="button button-accent"
                        onClick={() => setAdding(true)}
                      >
                        Add a section
                      </button>
                    </section>
                  ))}
                {tab === "appearance" && (
                  <EventPageAppearance
                    design={
                      doc.draft.data.root.props.eventDesign ??
                      defaultEventDesign
                    }
                    change={(design) =>
                      updateData({
                        ...doc.draft.data,
                        root: {
                          props: {
                            ...doc.draft.data.root.props,
                            eventLayout: "standalone",
                            eventDesign: design,
                          },
                        },
                      })
                    }
                  />
                )}
                {tab === "settings" && (
                  <EventPageSettings
                    event={event}
                    draft={doc.draft}
                    change={doc.change}
                    pageId={initial.id}
                    locale={initial.locale}
                  />
                )}
              </fieldset>
              {((showPreview && beside) || fullPreview) && active && (
                <UnsavedPreview
                  refreshVersion={previewVersion}
                  inline
                  fullScreen={fullPreview}
                  onFullScreenChange={setFullPreview}
                  endpoint={`${doc.base}/preview`}
                  payload={doc.payload}
                  focusId={
                    !fullPreview && tab === "content" && selected
                      ? eventSectionAnchor(selected.props.id)
                      : undefined
                  }
                />
              )}
            </div>
            {adding && (
              <EventSectionLibrary
                available={full ? [] : available}
                add={add}
                onClose={() => setAdding(false)}
                applyLayout={
                  layouts && blocks.length <= 70
                    ? () => {
                        setAdding(false);
                        setChoosingLayout(true);
                      }
                    : undefined
                }
              />
            )}
            {choosingLayout && (
              <EventLayoutPicker
                preserving
                onClose={() => setChoosingLayout(false)}
                onSelect={applyLayout}
              />
            )}
          </div>
        </EditorLocale>
      </EventEditorScope>
    </MediaPickerScope>
  );
}

export function EventPageEditor({
  eventId,
  pageId,
  locale,
  locked = false,
  active = true,
  onDirtyChange,
  onEventSaved,
}: {
  eventId: string;
  pageId: string;
  locale: string;
  locked?: boolean;
  active?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onEventSaved?: (event: EventDraft) => void;
}) {
  const { data, error, refresh } = useResource<CmsDetail>(
    `/api/admin/cms/content/${pageId}?locale=${encodeURIComponent(locale)}`,
  );
  if (error)
    return (
      <Notice>
        {error}{" "}
        <button className="inline-button" onClick={refresh}>
          Try again
        </button>
      </Notice>
    );
  if (!data) return <Loading />;
  if (!data.event || data.event.id !== eventId)
    return <Notice>This page does not belong to this event.</Notice>;
  return (
    <EventPageForm
      key={`${pageId}:${locale}`}
      initial={data}
      locked={locked}
      active={active}
      onDirtyChange={onDirtyChange}
      onEventSaved={onEventSaved}
    />
  );
}
