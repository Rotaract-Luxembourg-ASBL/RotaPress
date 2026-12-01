"use client";

import { useEffect, useRef } from "react";
import type { FormField } from "../form_schemas";
import { Icon } from "@/ui/icon";
import { FieldIcon } from "./field-icons";
import { fieldGroups, fieldHints, fieldLabels } from "./field-names";

/** Every kind of question as a tile with its drawing and plain name. */
export function QuestionPicker({
  disabled = false,
  focusFirst = false,
  onPick,
  onClose,
}: {
  disabled?: boolean;
  /** Opened from a button: the keyboard continues on the first tile. */
  focusFirst?: boolean;
  onPick: (type: FormField["type"]) => void;
  onClose?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusFirst) return;
    box.current
      ?.querySelector<HTMLButtonElement>(":scope section button")
      ?.focus();
    box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focusFirst]);
  return (
    <div
      className="form-picker"
      ref={box}
      role="group"
      aria-label="Add a question"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !onClose) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <header>
        <h3>Add a question</h3>
        {onClose && (
          <button
            type="button"
            className="forms-icon-button"
            aria-label="Close the list of questions"
            title="Close"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        )}
      </header>
      {fieldGroups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h4>{group.title}</h4>
          <div>
            {group.types.map((type) => (
              <button
                key={type}
                type="button"
                disabled={disabled}
                title={fieldHints[type]}
                onClick={() => onPick(type)}
              >
                <FieldIcon type={type} />
                <span>{fieldLabels[type]}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
