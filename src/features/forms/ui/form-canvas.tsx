"use client";
import { useEffect, useRef, useState } from "react";
import type { FormDefinition, FormField } from "../form_schemas";
import {
  formSizeSummary,
  isContentElement,
  MAX_FORM_ELEMENTS,
} from "../form_elements";
import { conditionSummary, dependentQuestions } from "../form_dependencies";
import { FieldEditor } from "./field-editor";
import { fieldGroups, fieldHints, fieldLabels } from "./field-names";
import { FormDetails } from "./form-edit-panels";
import { PublicFields } from "./public-fields";
import { appearanceAttributes } from "./form-pages";
import { Icon } from "@/ui/icon";
import { Dialog } from "@/ui/dialog";

type CardAction = "reorder" | "up" | "down";

/** Says on the card how this question is tied to the others. */
function CardLogic({ item, fields }: { item: FormField; fields: FormField[] }) {
  const own = conditionSummary(item, fields);
  const followUps = dependentQuestions(item.id, fields);
  if (!own.length && !followUps.length) return null;
  return (
    <ul className="form-canvas-logic">
      {own.map((sentence) => (
        <li key={sentence}>{sentence}</li>
      ))}
      {followUps.length > 0 && (
        <li>
          Decides{" "}
          {followUps.length === 1
            ? `“${followUps[0].label}”`
            : `${followUps.length} later questions`}
          .
        </li>
      )}
    </ul>
  );
}

export function FormBuildPanel({
  draft,
  disabled,
  selected,
  onSelect,
  onChange,
  onUpdate,
  onMove,
  onRemove,
  onDuplicate,
  onAdd,
  onFollowUp,
}: {
  draft: FormDefinition;
  disabled: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (draft: FormDefinition) => void;
  onUpdate: (index: number, field: FormField) => void;
  onMove: (index: number, target: number) => boolean;
  onRemove: (index: number) => void;
  onDuplicate: (index: number) => void;
  onAdd: (type: FormField["type"], at: number) => string | null;
  onFollowUp: (index: number) => string | null;
}) {
  const [inserting, setInserting] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [dragged, setDragged] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const refocus = useRef<{ id: string; action: CardAction } | null>(null);
  const index = draft.fields.findIndex((field) => field.id === selected);
  const field = draft.fields[index];
  const full = draft.fields.length >= MAX_FORM_ELEMENTS;
  const order = draft.fields.map((item) => item.id).join(" ");

  // Moving a card re-inserts it in the page, which drops keyboard focus.
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    const card = Array.from(list.current?.children ?? []).find(
      (item) => item.getAttribute("data-question") === target.id,
    );
    const button = card?.querySelector<HTMLButtonElement>(
      `[data-action="${target.action}"]`,
    );
    (button && !button.disabled
      ? button
      : card?.querySelector<HTMLButtonElement>('[data-action="reorder"]')
    )?.focus();
  }, [order]);

  function addAt(position: number) {
    setSearch("");
    setInserting(position);
  }
  function select(id: string | null) {
    setAdded(null);
    onSelect(id);
    if (window.innerWidth < 1100)
      requestAnimationFrame(() =>
        document
          .getElementById("form-inspector")
          ?.scrollIntoView({ block: "start", behavior: "smooth" }),
      );
  }
  function move(position: number, target: number, action: CardAction) {
    if (target < 0 || target >= draft.fields.length) return;
    const item = draft.fields[position];
    if (!onMove(position, target)) {
      setAnnouncement(`${item.label} could not be moved there.`);
      return;
    }
    refocus.current = { id: item.id, action };
    setAnnouncement(
      `${item.label} moved to position ${target + 1} of ${draft.fields.length}.`,
    );
  }
  const matches = (type: FormField["type"]) =>
    `${fieldLabels[type]} ${fieldHints[type]}`
      .toLowerCase()
      .includes(search.trim().toLowerCase());
  return (
    <div className="form-studio">
      <section className="form-canvas-workspace" aria-label="Form canvas">
        <div className="form-canvas-toolbar">
          <div>
            <strong>Your form</strong>
            <span>{formSizeSummary(draft.fields)}</span>
          </div>
          <button
            type="button"
            className="button button-outline"
            disabled={disabled || full}
            onClick={() => addAt(draft.fields.length)}
          >
            <Icon name="plus" />
            Add question
          </button>
        </div>
        <p className="field-help" id="form-reorder-help">
          Select a question to change it. Move it with its arrows, by dragging
          its handle, or with the arrow keys on the handle.
        </p>
        <p className="forms-visually-hidden" role="status">
          {announcement}
        </p>
        <div
          className="form-canvas-sheet forms-public"
          {...appearanceAttributes(draft)}
        >
          <button
            className="form-canvas-intro"
            aria-label="Edit form details"
            aria-pressed={!field}
            onClick={() => select(null)}
          >
            <h2>{draft.title || "Untitled form"}</h2>
            <p>
              {draft.description || "Add an introduction for your visitors"}
            </p>
            <span>
              Edit title and introduction <Icon name="edit" />
            </span>
          </button>
          <ol
            className="form-canvas-elements"
            data-layout={draft.layout ?? "stacked"}
            ref={list}
          >
            {draft.fields.map((item, position) => (
              <li
                key={item.id}
                className="form-canvas-element"
                data-question={item.id}
                data-selected={selected === item.id}
                data-drop-position={
                  dropTarget === position &&
                  dragged !== null &&
                  dragged !== position
                    ? dragged > position
                      ? "before"
                      : "after"
                    : undefined
                }
                data-wide={
                  item.width === "full" ||
                  isContentElement(item.type) ||
                  (item.width !== "half" &&
                    ["textarea", "radio", "multiselect", "rating"].includes(
                      item.type,
                    ))
                }
                data-half={item.width === "half"}
                onDragOver={(event) => {
                  if (dragged !== null) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDropTarget(position);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragged !== null && !disabled) onMove(dragged, position);
                  setDragged(null);
                  setDropTarget(null);
                }}
              >
                <div className="form-canvas-element-bar">
                  <button
                    className="form-drag-handle"
                    type="button"
                    data-action="reorder"
                    draggable={!disabled}
                    disabled={disabled}
                    aria-label={`Reorder ${item.label}`}
                    aria-describedby="form-reorder-help"
                    title="Drag to move, or use the arrow keys"
                    onDragStart={(event) => {
                      setDragged(position);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.id);
                    }}
                    onDragEnd={() => {
                      setDragged(null);
                      setDropTarget(null);
                    }}
                    onKeyDown={(event) => {
                      const step =
                        event.key === "ArrowUp"
                          ? -1
                          : event.key === "ArrowDown"
                            ? 1
                            : 0;
                      if (!step) return;
                      event.preventDefault();
                      move(position, position + step, "reorder");
                    }}
                    onClick={() => select(item.id)}
                  >
                    <Icon name="grip" strokeWidth={2.6} />
                  </button>
                  <button
                    className="form-canvas-select"
                    type="button"
                    aria-label={`Edit question ${position + 1}: ${item.label}`}
                    onClick={() => select(item.id)}
                  >
                    <span>{fieldLabels[item.type]}</span>
                  </button>
                  <div
                    className="form-canvas-tools"
                    role="group"
                    aria-label={`Actions for ${item.label}`}
                  >
                    <button
                      type="button"
                      className="forms-icon-button"
                      data-action="up"
                      disabled={disabled || position === 0}
                      aria-label={`Move ${item.label} up`}
                      title="Move up"
                      onClick={() => move(position, position - 1, "up")}
                    >
                      <Icon name="up" />
                    </button>
                    <button
                      type="button"
                      className="forms-icon-button"
                      data-action="down"
                      disabled={
                        disabled || position === draft.fields.length - 1
                      }
                      aria-label={`Move ${item.label} down`}
                      title="Move down"
                      onClick={() => move(position, position + 1, "down")}
                    >
                      <Icon name="down" />
                    </button>
                    <button
                      type="button"
                      className="forms-icon-button"
                      disabled={disabled || full}
                      aria-label={`Duplicate ${item.label}`}
                      title="Duplicate"
                      onClick={() => onDuplicate(position)}
                    >
                      <Icon name="duplicate" />
                    </button>
                    <button
                      type="button"
                      className="forms-icon-button"
                      disabled={disabled || draft.fields.length <= 1}
                      aria-label={`Delete ${item.label}`}
                      title="Delete"
                      onClick={() => onRemove(position)}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                </div>
                <CardLogic item={item} fields={draft.fields} />
                <div
                  className="form-canvas-field"
                  onClick={() => select(item.id)}
                >
                  {item.type === "page_break" ? (
                    <div className="form-canvas-break">
                      <Icon name="outline" />
                      <strong>{item.label}</strong>
                      <span>A new page starts here</span>
                    </div>
                  ) : (
                    <div inert>
                      <PublicFields
                        fields={[
                          {
                            ...item,
                            condition: null,
                            visibility: undefined,
                            requiredWhen: undefined,
                          },
                        ]}
                        answers={{}}
                        onChange={() => {}}
                        disabled
                      />
                    </div>
                  )}
                </div>
                <button
                  className="form-insert-here"
                  type="button"
                  aria-label={`Add a question after ${item.label}`}
                  title="Add a question here"
                  disabled={disabled || full}
                  onClick={() => addAt(position + 1)}
                >
                  <Icon name="plus" />
                </button>
              </li>
            ))}
          </ol>
          <button type="button" className="button button-accent" disabled>
            {draft.submitLabel}
          </button>
        </div>
        <div className="forms-actions">
          <button
            className="button button-outline"
            disabled={disabled || full}
            onClick={() => addAt(draft.fields.length)}
          >
            <Icon name="plus" />
            Add question
          </button>
          <span className="field-help">
            {full
              ? `This form has the most items it can hold (${MAX_FORM_ELEMENTS}).`
              : `${draft.fields.length} of ${MAX_FORM_ELEMENTS} items used`}
          </span>
        </div>
      </section>
      <aside
        className="panel form-inspector"
        id="form-inspector"
        aria-label={field ? "Question editor" : "Form details editor"}
      >
        {field ? (
          <FieldEditor
            key={field.id}
            field={field}
            fields={draft.fields}
            index={index}
            full={full}
            onSelect={select}
            onFollowUp={() => setAdded(onFollowUp(index))}
            disabled={disabled}
            focusLabel={added === field.id}
            onChange={(next) => onUpdate(index, next)}
          />
        ) : (
          <fieldset className="forms-fieldset" disabled={disabled}>
            <FormDetails draft={draft} onChange={onChange} />
          </fieldset>
        )}
      </aside>
      {inserting !== null && (
        <Dialog
          title="Add a question"
          onClose={() => setInserting(null)}
          initialFocusRef={searchBox}
        >
          <div className="form-element-picker">
            <input
              type="search"
              ref={searchBox}
              aria-label="Find a question type"
              placeholder="Search, for example “email” or “choice”"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {fieldGroups.map((group) => {
              const types = group.types.filter(matches);
              return types.length ? (
                <section key={group.title}>
                  <h3>{group.title}</h3>
                  <div>
                    {types.map((type) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => {
                          setAdded(onAdd(type, inserting));
                          setInserting(null);
                        }}
                      >
                        <strong>{fieldLabels[type]}</strong>
                        <span>{fieldHints[type]}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null;
            })}
            {!fieldGroups.some((group) => group.types.some(matches)) && (
              <p>Nothing matches. Try “choice”, “date” or “page”.</p>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
