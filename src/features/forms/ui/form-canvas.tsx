"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormDefinition, FormField } from "../form_schemas";
import {
  formSizeSummary,
  hasOptions,
  MAX_FORM_ELEMENTS,
} from "../form_elements";
import { AutoText } from "./auto-text";
import { appearanceAttributes } from "./form-pages";
import { QuestionCard, type CardAction } from "./question-card";
import { QuestionOptions } from "./question-options";
import { QuestionPicker } from "./question-picker";
import { Icon } from "@/ui/icon";

const besideQuery = "(min-width: 65rem)";
function watchWidth(notify: () => void) {
  const query = window.matchMedia(besideQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}
/** Whether there is room for a panel beside the form. */
const useRoomBeside = () =>
  useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(besideQuery).matches,
    () => true,
  );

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
  const [dragged, setDragged] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const refocus = useRef<{ id: string; action: CardAction } | null>(null);
  const pickerTrigger = useRef<Element | null>(null);
  const beside = useRoomBeside();
  const index = draft.fields.findIndex((field) => field.id === selected);
  const field = draft.fields[index];
  const full = draft.fields.length >= MAX_FORM_ELEMENTS;
  const order = draft.fields.map((item) => item.id).join(" ");

  // Moving or closing a card re-renders it, which drops keyboard focus.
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
  }, [order, selected]);

  function select(id: string | null) {
    setAdded(null);
    setInserting(null);
    if (id === null && selected)
      refocus.current = { id: selected, action: "open" };
    onSelect(id);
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
  function openPicker(at: number) {
    pickerTrigger.current = document.activeElement;
    setInserting(at);
  }
  function closePicker() {
    setInserting(null);
    const trigger = pickerTrigger.current;
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
  }
  function add(type: FormField["type"], at: number) {
    setAdded(onAdd(type, at));
    setInserting(null);
  }
  const options = field && (
    <QuestionOptions
      key={field.id}
      field={field}
      fields={draft.fields}
      index={index}
      full={full}
      disabled={disabled}
      onSelect={select}
      onFollowUp={() => setAdded(onFollowUp(index))}
      onChange={(next) => onUpdate(index, next)}
      onDone={beside ? () => select(null) : undefined}
    />
  );
  const picker = (at: number) => (
    <li className="form-card-picker" key="picker">
      <QuestionPicker
        focusFirst
        onPick={(type) => add(type, at)}
        onClose={closePicker}
      />
    </li>
  );
  return (
    <div className="form-builder">
      <section className="form-builder-canvas" aria-label="Form canvas">
        <p className="forms-visually-hidden" id="form-reorder-help">
          Drag to move, or press the up and down arrow keys.
        </p>
        <p className="forms-visually-hidden" role="status">
          {announcement}
        </p>
        <div
          className="form-sheet forms-public"
          {...appearanceAttributes(draft)}
          onClick={(event) => {
            if (event.target === event.currentTarget && selected) select(null);
          }}
        >
          <fieldset className="form-sheet-intro" disabled={disabled}>
            <AutoText
              className="form-sheet-title"
              aria-label="Form title"
              placeholder="Form title"
              maxLength={160}
              value={draft.title}
              onChange={(event) =>
                onChange({
                  ...draft,
                  title: event.target.value.replace(/\s*\n\s*/g, " "),
                })
              }
            />
            <AutoText
              multiline
              className="form-sheet-text"
              aria-label="Introduction"
              placeholder="Add an introduction for your visitors (optional)"
              maxLength={2500}
              value={draft.description}
              onChange={(event) =>
                onChange({ ...draft, description: event.target.value })
              }
            />
          </fieldset>
          <ol
            className="form-cards"
            data-layout={draft.layout ?? "stacked"}
            ref={list}
          >
            {draft.fields.flatMap((item, position) => [
              <QuestionCard
                key={item.id}
                item={item}
                position={position}
                fields={draft.fields}
                selected={selected === item.id}
                disabled={disabled}
                full={full}
                focusLabel={added === item.id}
                dropPosition={
                  dropTarget === position &&
                  dragged !== null &&
                  dragged !== position
                    ? dragged > position
                      ? "before"
                      : "after"
                    : undefined
                }
                options={
                  !beside && selected === item.id ? (
                    <details
                      className="form-card-more"
                      open={hasOptions(item.type) || undefined}
                    >
                      <summary>More options</summary>
                      {options}
                    </details>
                  ) : undefined
                }
                onSelect={select}
                onUpdate={(next) => onUpdate(position, next)}
                onMove={(target, action) => move(position, target, action)}
                onDuplicate={() => onDuplicate(position)}
                onRemove={() => onRemove(position)}
                onInsert={() => openPicker(position + 1)}
                onDragStart={() => setDragged(position)}
                onDragEnd={() => {
                  setDragged(null);
                  setDropTarget(null);
                }}
                onDragOver={() => {
                  if (dragged === null) return false;
                  setDropTarget(position);
                  return true;
                }}
                onDrop={() => {
                  if (dragged !== null && !disabled) onMove(dragged, position);
                  setDragged(null);
                  setDropTarget(null);
                }}
              />,
              ...(inserting === position + 1 && inserting < draft.fields.length
                ? [picker(inserting)]
                : []),
            ])}
            {inserting === draft.fields.length && picker(inserting)}
          </ol>
          <fieldset className="form-sheet-end" disabled={disabled}>
            <input
              className="form-sheet-submit"
              aria-label="Button label"
              title="The button visitors press to send the form"
              maxLength={80}
              size={Math.max(8, draft.submitLabel.length + 1)}
              value={draft.submitLabel}
              onChange={(event) =>
                onChange({ ...draft, submitLabel: event.target.value })
              }
            />
            <label className="form-sheet-thanks">
              <span>
                <Icon name="check" />
                After sending, visitors read
              </span>
              <AutoText
                multiline
                aria-label="Message after sending"
                maxLength={1000}
                value={draft.successMessage}
                onChange={(event) =>
                  onChange({ ...draft, successMessage: event.target.value })
                }
              />
            </label>
          </fieldset>
        </div>
        <div className="form-builder-add">
          <button
            type="button"
            className="button button-outline"
            disabled={disabled || full}
            onClick={() => openPicker(draft.fields.length)}
          >
            <Icon name="plus" />
            Add question
          </button>
          <span className="field-help">
            {full
              ? `This form has the most items it can hold (${MAX_FORM_ELEMENTS}).`
              : formSizeSummary(draft.fields)}
          </span>
        </div>
      </section>
      {beside && (
        <aside className="form-builder-side" aria-label="Beside the form">
          {options || (
            <QuestionPicker
              disabled={disabled || full}
              onPick={(type) => add(type, draft.fields.length)}
            />
          )}
        </aside>
      )}
    </div>
  );
}
