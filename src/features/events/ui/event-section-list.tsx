"use client";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { CmsData } from "@/features/cms/cms_schemas";
import { ActionsMenu } from "@/ui/actions-menu";
import { Icon } from "@/ui/icon";
import { eventSectionTitle } from "../event_sections";
import { sectionLabel } from "./event-section-fields";

/** A row's name: its visible title, with the section type when the title does not say it. */
function sectionRowName(title: string, label: string) {
  const name = title.trim();
  const lower = name.toLowerCase();
  if (!name || label.toLowerCase().includes(lower)) return label;
  if (lower.includes(label.toLowerCase())) return name;
  return `${name} (${label})`;
}

/** The page's sections in order: open one, drag it, hide it or remove it. */
export function EventSectionList({
  data,
  disabled,
  full,
  select,
  move,
  toggle,
  duplicate,
  remove,
}: {
  data: CmsData;
  disabled: boolean;
  full: boolean;
  select: (id: string) => void;
  move: (from: number, to: number) => void;
  toggle: (id: string, visible: boolean) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
}) {
  const hidden = data.root.props.eventHiddenSections ?? [];
  const list = useRef<HTMLOListElement>(null);
  const refocus = useRef<{ id: string; control: string } | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const order = data.content.map((block) => block.props.id).join(" ");

  // A row that moves is re-inserted, which drops keyboard focus.
  useEffect(() => {
    const wanted = refocus.current;
    if (!wanted) return;
    refocus.current = null;
    Array.from(list.current?.children ?? [])
      .find((row) => row.getAttribute("data-section") === wanted.id)
      ?.querySelector<HTMLElement>(wanted.control)
      ?.focus();
  }, [order]);

  /** Move a row and say where it went: the list shows no position numbers. */
  function relocate(from: number, to: number) {
    const block = data.content[from];
    const name = sectionRowName(
      eventSectionTitle(block),
      sectionLabel(block.type),
    );
    setAnnouncement(`${name} moved to ${to + 1} of ${data.content.length}.`);
    move(from, to);
  }
  function shift(from: number, to: number, control: string) {
    if (to < 0 || to >= data.content.length) return;
    refocus.current = { id: data.content[from].props.id, control };
    relocate(from, to);
  }
  /** Close the row's menu, then act. */
  function choose(event: MouseEvent<HTMLButtonElement>, act: () => void) {
    const menu = event.currentTarget.closest("details");
    if (menu) menu.open = false;
    act();
  }
  function endDrag() {
    setDragged(null);
    setTarget(null);
  }

  return (
    <nav className="event-section-list" aria-label="Event page editor">
      <ol ref={list}>
        {data.content.map((block, index) => {
          const id = block.props.id;
          const label = sectionLabel(block.type);
          const title = eventSectionTitle(block);
          const off = hidden.includes(id);
          const name = sectionRowName(title, label);
          return (
            <li
              key={id}
              data-section={id}
              data-hidden={off}
              data-dragging={dragged === index}
              data-drop-position={
                target === index && dragged !== null && dragged !== index
                  ? dragged > index
                    ? "before"
                    : "after"
                  : undefined
              }
              onDragOver={(event) => {
                if (dragged === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setTarget(index);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged !== null && dragged !== index && !disabled)
                  relocate(dragged, index);
                endDrag();
              }}
            >
              <button
                type="button"
                className="event-section-grip"
                draggable={!disabled}
                aria-label={`Reorder ${name}`}
                title="Drag to move, or use the arrow keys"
                onDragStart={(event) => {
                  setDragged(index);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", id);
                }}
                onDragEnd={endDrag}
                onKeyDown={(event) => {
                  const step =
                    event.key === "ArrowUp"
                      ? -1
                      : event.key === "ArrowDown"
                        ? 1
                        : 0;
                  if (!step) return;
                  event.preventDefault();
                  shift(index, index + step, ".event-section-grip");
                }}
              >
                <Icon name="grip" strokeWidth={2.6} />
              </button>
              <button
                type="button"
                className="event-section-open"
                aria-label={`Edit ${name}${off ? ", hidden" : ""}`}
                onClick={() => select(id)}
              >
                <strong>{title}</strong>
                <small>{off ? `Hidden · ${label}` : label}</small>
              </button>
              <label className="event-section-switch" title={`Show ${name}`}>
                <input
                  type="checkbox"
                  aria-label={`Show ${name}`}
                  checked={!off}
                  onChange={(event) => toggle(id, event.target.checked)}
                />
                <span aria-hidden="true" />
              </label>
              <ActionsMenu label={`Actions for ${name}`} disabled={disabled}>
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={(event) =>
                    choose(event, () => shift(index, index - 1, "summary"))
                  }
                >
                  <Icon name="up" />
                  Move up
                </button>
                <button
                  type="button"
                  disabled={index === data.content.length - 1}
                  onClick={(event) =>
                    choose(event, () => shift(index, index + 1, "summary"))
                  }
                >
                  <Icon name="down" />
                  Move down
                </button>
                <button
                  type="button"
                  disabled={full}
                  onClick={(event) => choose(event, () => duplicate(id))}
                >
                  <Icon name="duplicate" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={(event) => choose(event, () => remove(id))}
                >
                  <Icon name="trash" />
                  Remove
                </button>
              </ActionsMenu>
            </li>
          );
        })}
      </ol>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </nav>
  );
}
