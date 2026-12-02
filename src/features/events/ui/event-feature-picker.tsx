"use client";

import { eventModules, type EventModuleKey } from "../event_modules";
import { presetModuleDependencies } from "../event_templates";
import { eventFeaturePresentation } from "./event-feature-catalogue";
import { Icon } from "@/ui/icon";

/** The tools of a new event as chips: tick what it needs, more can be added later. */
export function EventFeaturePicker({
  selected,
  onChange,
}: {
  selected: EventModuleKey[];
  onChange: (keys: EventModuleKey[]) => void;
}) {
  function toggle(key: EventModuleKey, checked: boolean) {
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
      <legend>Tools</legend>
      <div className="event-tools-chips">
        {(Object.keys(eventModules) as EventModuleKey[]).map((key) => {
          const feature = eventFeaturePresentation[key];
          return (
            <label key={key} title={feature.description}>
              <input
                type="checkbox"
                aria-label={feature.label}
                checked={selected.includes(key)}
                onChange={(event) => toggle(key, event.target.checked)}
              />
              <Icon name={feature.icon} width="16" height="16" />
              {feature.label}
              <Icon name="check" width="14" height="14" />
            </label>
          );
        })}
      </div>
      <p className="field-help">
        {selected.length
          ? "It starts as a private draft. You can add or remove tools later."
          : "Details only: no page yet. You can add tools later."}
      </p>
    </fieldset>
  );
}
