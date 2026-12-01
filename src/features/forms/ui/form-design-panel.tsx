"use client";
import type { FormDefinition } from "../form_schemas";
import { DraftPreview } from "./form-edit-panels";
import { Segments } from "./question-options";

export function FormDesignPanel({
  draft,
  disabled,
  onChange,
}: {
  draft: FormDefinition;
  disabled: boolean;
  onChange: (next: FormDefinition) => void;
}) {
  const appearance = draft.appearance ?? {
    theme: "club",
    corners: "rounded",
    density: "comfortable",
  };
  return (
    <div className="form-design-layout">
      <fieldset className="panel form-stack forms-fieldset" disabled={disabled}>
        <h2>Form design</h2>
        <div
          className="form-theme-choices"
          role="group"
          aria-label="Color theme"
        >
          {(
            [
              ["club", "Club colors"],
              ["paper", "Paper"],
              ["ocean", "Ocean"],
              ["plum", "Plum"],
            ] as const
          ).map(([theme, label]) => (
            <button
              key={theme}
              type="button"
              aria-pressed={appearance.theme === theme}
              data-theme={theme}
              onClick={() =>
                onChange({ ...draft, appearance: { ...appearance, theme } })
              }
            >
              <span />
              {label}
            </button>
          ))}
        </div>
        <Segments
          label="Columns"
          value={draft.layout ?? "stacked"}
          options={
            [
              ["stacked", "One"],
              ["two-column", "Two on wide screens"],
            ] as const
          }
          onChange={(layout) => onChange({ ...draft, layout })}
        />
        <Segments
          label="Corners"
          value={appearance.corners}
          options={
            [
              ["rounded", "Rounded"],
              ["square", "Square"],
            ] as const
          }
          onChange={(corners) =>
            onChange({ ...draft, appearance: { ...appearance, corners } })
          }
        />
        <Segments
          label="Spacing"
          value={appearance.density}
          options={
            [
              ["comfortable", "Comfortable"],
              ["compact", "Compact"],
            ] as const
          }
          onChange={(density) =>
            onChange({ ...draft, appearance: { ...appearance, density } })
          }
        />
        <p className="field-help">
          Visitors see the new design after you publish the form.
        </p>
      </fieldset>
      <DraftPreview definition={draft} />
    </div>
  );
}
