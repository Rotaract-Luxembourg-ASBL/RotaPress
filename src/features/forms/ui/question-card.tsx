"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FormField } from "../form_schemas";
import { isContentElement } from "../form_elements";
import { conditionSummary, visibilityRules } from "../form_dependencies";
import { Icon } from "@/ui/icon";
import { AutoText } from "./auto-text";
import { ConditionSentence } from "./condition-sentence";
import { BuilderIcon } from "./field-icons";
import { labelName } from "./field-names";
import { PublicFields } from "./public-fields";

export type CardAction = "reorder" | "up" | "down" | "open";

/** The question as visitors see it, without its conditions applied. */
function Preview({ item, bare }: { item: FormField; bare: boolean }) {
  if (item.type === "page_break")
    return bare ? null : (
      <div className="form-card-break">
        <Icon name="outline" />
        <strong>{item.label}</strong>
        <span>A new page starts here</span>
      </div>
    );
  if (bare && item.type === "heading") return null;
  return (
    <div className="form-card-preview" inert data-bare={bare || undefined}>
      <PublicFields
        fields={[
          {
            ...item,
            ...(bare ? { label: "", description: "", required: false } : {}),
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
  );
}

/**
 * One question on the form. It looks like the real question until it is
 * selected; then its wording, help text, "required" and condition are edited
 * right where they appear.
 */
export function QuestionCard({
  item,
  position,
  fields,
  selected,
  disabled,
  full,
  focusLabel,
  dropPosition,
  options,
  onSelect,
  onUpdate,
  onMove,
  onDuplicate,
  onRemove,
  onInsert,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  item: FormField;
  position: number;
  fields: FormField[];
  selected: boolean;
  disabled: boolean;
  full: boolean;
  /** A question that was just added starts with its wording selected. */
  focusLabel: boolean;
  dropPosition?: "before" | "after";
  /** The type's own options, shown inside the card on narrow screens. */
  options?: ReactNode;
  onSelect: (id: string | null) => void;
  onUpdate: (field: FormField) => void;
  onMove: (target: number, action: CardAction) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onInsert: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: () => boolean;
  onDrop: () => void;
}) {
  const label = useRef<HTMLTextAreaElement>(null);
  const [adding, setAdding] = useState(false);
  // A condition that was started but never completed is not kept open.
  if (!selected && adding) setAdding(false);
  useEffect(() => {
    if (!focusLabel) return;
    label.current?.focus();
    label.current?.select();
  }, [focusLabel]);
  const question = !isContentElement(item.type);
  const earlier = fields
    .slice(0, position)
    .filter((field) => !isContentElement(field.type));
  const visibility = visibilityRules(item);
  const canDepend = item.type !== "page_break" && earlier.length > 0;
  const editingCondition = canDepend && (Boolean(visibility) || adding);
  const chips = conditionSummary(item, fields);
  const wide =
    selected ||
    item.width === "full" ||
    !question ||
    (item.width !== "half" &&
      ["textarea", "radio", "multiselect", "rating"].includes(item.type));
  return (
    <li
      className="form-card"
      data-question={item.id}
      data-type={item.type}
      data-selected={selected}
      data-drop-position={dropPosition}
      data-wide={wide}
      data-half={item.width === "half" && !selected}
      onDragOver={(event) => {
        if (!onDragOver()) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDrop={(event) => {
        event.preventDefault();
        onDrop();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !selected) return;
        event.stopPropagation();
        onSelect(null);
      }}
    >
      <button
        className="form-card-grip"
        type="button"
        data-action="reorder"
        draggable={!disabled}
        disabled={disabled}
        aria-label={`Reorder ${item.label}`}
        aria-describedby="form-reorder-help"
        title="Drag to move, or use the arrow keys"
        onDragStart={(event) => {
          onDragStart();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", item.id);
        }}
        onDragEnd={onDragEnd}
        onKeyDown={(event) => {
          const step =
            event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
          if (!step) return;
          event.preventDefault();
          onMove(position + step, "reorder");
        }}
        onClick={() => onSelect(item.id)}
      >
        <Icon name="grip" strokeWidth={2.6} />
      </button>
      {selected ? (
        <div className="form-card-editor">
          <fieldset disabled={disabled} className="form-card-words">
            <AutoText
              ref={label}
              className="form-card-label"
              aria-label={labelName(item.type)}
              placeholder={labelName(item.type)}
              value={item.label}
              maxLength={200}
              onChange={(event) =>
                onUpdate({
                  ...item,
                  label: event.target.value.replace(/\s*\n\s*/g, " "),
                })
              }
            />
            <AutoText
              multiline
              className="form-card-help"
              aria-label={
                item.type === "heading" ? "Text under the heading" : "Help text"
              }
              placeholder={
                question ? "Help text (optional)" : "Text underneath (optional)"
              }
              maxLength={1500}
              value={item.description}
              onChange={(event) =>
                onUpdate({ ...item, description: event.target.value })
              }
            />
          </fieldset>
          <Preview item={item} bare />
          {editingCondition && (
            <ConditionSentence
              lead="Show this question when"
              value={visibility}
              earlier={earlier}
              disabled={disabled}
              focusFirst={adding && !visibility}
              onChange={(next) =>
                onUpdate({ ...item, condition: null, visibility: next })
              }
              onClose={() => setAdding(false)}
            />
          )}
          {chips
            .filter((chip) => chip.startsWith("Required when"))
            .map((chip) => (
              <p className="form-card-chip" key={chip}>
                <BuilderIcon name="condition" />
                {chip}
              </p>
            ))}
          {options}
          <div className="form-card-foot">
            <div
              className="form-card-tools"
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
                onClick={() => onMove(position - 1, "up")}
              >
                <Icon name="up" />
              </button>
              <button
                type="button"
                className="forms-icon-button"
                data-action="down"
                disabled={disabled || position === fields.length - 1}
                aria-label={`Move ${item.label} down`}
                title="Move down"
                onClick={() => onMove(position + 1, "down")}
              >
                <Icon name="down" />
              </button>
              <button
                type="button"
                className="forms-icon-button"
                disabled={disabled || full}
                aria-label={`Duplicate ${item.label}`}
                title="Duplicate"
                onClick={onDuplicate}
              >
                <Icon name="duplicate" />
              </button>
              <button
                type="button"
                className="forms-icon-button"
                disabled={disabled || fields.length <= 1}
                aria-label={`Delete ${item.label}`}
                title="Delete"
                onClick={onRemove}
              >
                <Icon name="trash" />
              </button>
            </div>
            {canDepend && !editingCondition && (
              <button
                type="button"
                className="form-card-rule"
                disabled={disabled}
                onClick={() => setAdding(true)}
              >
                <BuilderIcon name="condition" />
                Show only when…
              </button>
            )}
            {question && (
              <label className="form-card-required">
                Required
                <span className="settings-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    disabled={disabled}
                    checked={item.required}
                    onChange={(event) =>
                      onUpdate({ ...item, required: event.target.checked })
                    }
                  />
                  <span className="settings-switch-track" aria-hidden="true" />
                </span>
              </label>
            )}
          </div>
        </div>
      ) : (
        <>
          {chips.length > 0 && (
            <ul className="form-card-chips">
              {chips.map((chip) => (
                <li className="form-card-chip" key={chip}>
                  <BuilderIcon name="condition" />
                  {chip}
                </li>
              ))}
            </ul>
          )}
          <Preview item={item} bare={false} />
          <button
            className="form-card-open"
            type="button"
            data-action="open"
            aria-label={`Edit ${question ? "question" : "item"} ${position + 1}: ${item.label}`}
            onClick={() => onSelect(item.id)}
          />
        </>
      )}
      <button
        className="form-card-insert"
        type="button"
        aria-label={`Add a question after ${item.label}`}
        title="Add a question here"
        disabled={disabled || full}
        onClick={onInsert}
      >
        <Icon name="plus" />
      </button>
    </li>
  );
}
