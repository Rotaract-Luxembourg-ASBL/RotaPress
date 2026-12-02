"use client";

import { eventModules, type EventModuleKey } from "../event_modules";
import { presetModuleDependencies } from "../event_templates";
import { eventFeaturePresentation } from "./event-feature-catalogue";
import { useId } from "react";
import { Icon } from "@/ui/icon";

/**
 * The tools of a new event as chips: tick what it needs, more can be added later.
 * Without `onChange` it names the tools a copy switches on, which are not a choice.
 */
export function EventFeaturePicker({
  selected,
  onChange,
}: {
  selected: EventModuleKey[];
  onChange?: (keys: EventModuleKey[]) => void;
}) {
  const id = useId();
  function toggle(key: EventModuleKey, checked: boolean) {
    if (!onChange) return;
    if (checked) {
      onChange([
        ...new Set([...selected, ...presetModuleDependencies(key), key]),
      ]);
      return;
    }
    onChange(
      selected.filter(
        (item) => item !== key && !presetModuleDependencies(item).includes(key),
      ),
    );
  }
  return (
    <fieldset className="event-tools">
      <legend>{onChange ? "Tools" : "Tools it switches on"}</legend>
      <div className="event-tools-chips">
        {(Object.keys(eventModules) as EventModuleKey[])
          .filter((key) => onChange || selected.includes(key))
          .map((key) => {
            const feature = eventFeaturePresentation[key];
            return (
              <label key={key}>
                <input
                  type="checkbox"
                  aria-label={feature.label}
                  aria-describedby={`${id}-${key}`}
                  checked={selected.includes(key)}
                  disabled={!onChange}
                  onChange={(event) => toggle(key, event.target.checked)}
                />
                {/* Read out with the tool; the chip itself stays one short word. */}
                <span id={`${id}-${key}`} className="event-tools-note">
                  {feature.description}
                </span>
                <Icon name={feature.icon} width="16" height="16" />
                {feature.label}
                <Icon name="check" width="14" height="14" />
              </label>
            );
          })}
      </div>
      {onChange && (
        <p className="field-help">
          {selected.length
            ? "You can add or remove tools later."
            : "Details only: no page yet."}
        </p>
      )}
    </fieldset>
  );
}
