"use client";

import { useEffect, useRef } from "react";
import { FieldLogicEditor } from "./field-logic-editor";
import { ChoiceListEditor } from "./choice-list-editor";
import { FollowUps } from "./field-follow-ups";
import {
  acceptsPlaceholder,
  fieldGroups,
  fieldLabels,
  labelName,
} from "./field-names";
import type { FormField } from "../form_schemas";
import { hasOptions, isContentElement } from "../form_elements";

export function FieldEditor({
  field,
  fields,
  index,
  disabled,
  full,
  focusLabel,
  onChange,
  onSelect,
  onFollowUp,
}: {
  field: FormField;
  /** Every item of the form, to describe how questions depend on each other. */
  fields: FormField[];
  index: number;
  disabled: boolean;
  full: boolean;
  /** A question that was just added starts with its wording selected. */
  focusLabel: boolean;
  onChange: (next: FormField) => void;
  onSelect: (id: string) => void;
  onFollowUp: () => void;
}) {
  const label = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusLabel) return;
    label.current?.focus();
    label.current?.select();
  }, [focusLabel]);
  const question = !isContentElement(field.type);
  const hasMore = question && (field.width ?? "auto") !== "auto";
  return (
    <section className="forms-field-editor" aria-label="Question settings">
      <header className="forms-field-editor-heading">
        <h2>
          {question ? "Question" : "Item"} {index + 1}
        </h2>
        <span className="forms-badge">{fieldLabels[field.type]}</span>
      </header>
      <fieldset disabled={disabled} className="form-stack forms-fieldset">
        <label>
          {labelName(field.type)}
          <input
            ref={label}
            value={field.label}
            maxLength={200}
            onChange={(event) =>
              onChange({ ...field, label: event.target.value })
            }
          />
        </label>
        <label>
          Answer type
          <select
            value={field.type}
            onChange={(event) => {
              const type = event.target.value as FormField["type"];
              onChange({
                ...field,
                type,
                validation: undefined,
                ratingScale: undefined,
                required: isContentElement(type) ? false : field.required,
                requiredWhen: isContentElement(type)
                  ? undefined
                  : field.requiredWhen,
                visibility:
                  type === "page_break" ? undefined : field.visibility,
                condition: type === "page_break" ? null : field.condition,
                options: hasOptions(type)
                  ? field.options.length
                    ? field.options
                    : ["First choice", "Second choice"]
                  : [],
              });
            }}
          >
            {fieldGroups.map((group) => (
              <optgroup key={group.title} label={group.title}>
                {group.types.map((type) => (
                  <option key={type} value={type}>
                    {fieldLabels[type]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {hasOptions(field.type) && (
          <ChoiceListEditor
            options={field.options}
            onChange={(options) => onChange({ ...field, options })}
          />
        )}
        {field.type === "rating" && (
          <label>
            Rating scale
            <select
              value={field.ratingScale ?? 5}
              onChange={(event) =>
                onChange({
                  ...field,
                  ratingScale: Number(event.target.value) as 5 | 10,
                })
              }
            >
              <option value={5}>1 to 5</option>
              <option value={10}>1 to 10</option>
            </select>
          </label>
        )}
        {question && (
          <label className="forms-check">
            <input
              type="checkbox"
              checked={field.required}
              onChange={(event) =>
                onChange({ ...field, required: event.target.checked })
              }
            />
            <span>
              {field.type === "consent"
                ? "Consent is required"
                : "Answer is required"}
            </span>
          </label>
        )}
        <label>
          {field.type === "heading" ? "Text under the heading" : "Help text"}
          <textarea
            rows={2}
            maxLength={1500}
            value={field.description}
            onChange={(event) =>
              onChange({ ...field, description: event.target.value })
            }
          />
          {question && (
            <span className="field-help">
              {field.type === "consent"
                ? "Shown under the wording and kept with every response."
                : "Shown under the question."}
            </span>
          )}
        </label>
        {question && (
          <details className="forms-advanced" open={hasMore || undefined}>
            <summary>More options</summary>
            <div className="form-stack forms-advanced-content">
              {acceptsPlaceholder(field.type) && (
                <label>
                  Example answer
                  <input
                    maxLength={160}
                    value={field.placeholder ?? ""}
                    onChange={(event) =>
                      onChange({ ...field, placeholder: event.target.value })
                    }
                  />
                  <span className="field-help">
                    Shown in grey inside the empty box.
                  </span>
                </label>
              )}
              <label>
                Width
                <select
                  value={field.width ?? "auto"}
                  onChange={(event) =>
                    onChange({
                      ...field,
                      width: event.target.value as FormField["width"],
                    })
                  }
                >
                  <option value="auto">Same as the form</option>
                  <option value="full">Full width</option>
                  <option value="half">Half width on wide screens</option>
                </select>
              </label>
            </div>
          </details>
        )}
        {field.type !== "page_break" && (
          <FieldLogicEditor
            field={field}
            fields={fields}
            earlier={fields
              .slice(0, index)
              .filter((item) => !isContentElement(item.type))}
            onChange={onChange}
          />
        )}
        {question && (
          <FollowUps
            field={field}
            fields={fields}
            full={full}
            onSelect={onSelect}
            onFollowUp={onFollowUp}
          />
        )}
      </fieldset>
    </section>
  );
}
