"use client";

import { useState } from "react";
import type { FormField } from "../form_schemas";
import { hasOptions, isContentElement } from "../form_elements";
import { Icon } from "@/ui/icon";
import { ChoiceListEditor } from "./choice-list-editor";
import { ConditionSentence } from "./condition-sentence";
import { FollowUps } from "./field-follow-ups";
import { FieldIcon } from "./field-icons";
import { acceptsPlaceholder, fieldGroups, fieldLabels } from "./field-names";

const limitTypes = ["number", "text", "textarea", "email", "phone", "url"];

/** One of a few named options, as buttons side by side. */
export function Segments<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="form-segments" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map(([option, name]) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * What only this kind of question has: its choices, scale and limits. The
 * wording, help text and "required" are edited on the question itself.
 */
export function QuestionOptions({
  field,
  fields,
  index,
  disabled,
  full,
  onChange,
  onSelect,
  onFollowUp,
  onDone,
}: {
  field: FormField;
  /** Every item of the form, to describe how questions depend on each other. */
  fields: FormField[];
  index: number;
  disabled: boolean;
  full: boolean;
  onChange: (next: FormField) => void;
  onSelect: (id: string) => void;
  onFollowUp: () => void;
  /** Shown as a close button when the options sit beside the form. */
  onDone?: () => void;
}) {
  const [sometimes, setSometimes] = useState(false);
  const question = !isContentElement(field.type);
  const limits = field.validation ?? {};
  const earlier = fields
    .slice(0, index)
    .filter((item) => !isContentElement(item.type));
  const numeric = field.type === "number";
  return (
    <section className="form-options" aria-label="Question options">
      <header>
        <FieldIcon type={field.type} />
        <h2>Question options</h2>
        {onDone && (
          <button
            type="button"
            className="forms-icon-button"
            aria-label="Close question options"
            title="Close"
            onClick={onDone}
          >
            <Icon name="close" />
          </button>
        )}
      </header>
      <fieldset disabled={disabled} className="form-stack forms-fieldset">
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
          <Segments
            label="Scale"
            value={field.ratingScale ?? 5}
            options={
              [
                [5, "1 to 5"],
                [10, "1 to 10"],
              ] as const
            }
            onChange={(ratingScale) => onChange({ ...field, ratingScale })}
          />
        )}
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
        {limitTypes.includes(field.type) && (
          <div className="form-options-pair">
            {(numeric
              ? [
                  ["minimum", "Smallest number"],
                  ["maximum", "Largest number"],
                ]
              : [
                  ["minLength", "Fewest characters"],
                  ["maxLength", "Most characters"],
                ]
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  value={limits[key as keyof typeof limits] ?? ""}
                  step={numeric ? "any" : 1}
                  min={numeric ? undefined : key === "maxLength" ? 1 : 0}
                  max={numeric ? undefined : 10000}
                  onChange={(event) =>
                    onChange({
                      ...field,
                      validation: {
                        ...limits,
                        [key]:
                          event.target.value === ""
                            ? undefined
                            : Number(event.target.value),
                      },
                    })
                  }
                />
              </label>
            ))}
          </div>
        )}
        {question && (
          <Segments
            label="Width"
            value={field.width ?? "auto"}
            options={
              [
                ["auto", "Automatic"],
                ["full", "Full"],
                ["half", "Half"],
              ] as const
            }
            onChange={(width) => onChange({ ...field, width })}
          />
        )}
        {question &&
          !field.required &&
          earlier.length > 0 &&
          (field.requiredWhen || sometimes ? (
            <ConditionSentence
              lead="Required when"
              value={field.requiredWhen}
              earlier={earlier}
              focusFirst={sometimes && !field.requiredWhen}
              onChange={(next) => onChange({ ...field, requiredWhen: next })}
              onClose={() => setSometimes(false)}
            />
          ) : (
            <button
              type="button"
              className="inline-button form-options-link"
              onClick={() => setSometimes(true)}
            >
              Required only for some answers…
            </button>
          ))}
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
