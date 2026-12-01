"use client";

import { useEffect, useRef } from "react";
import { Icon } from "@/ui/icon";

const MAX_CHOICES = 30;

/** One row per choice, in the order visitors see them. */
export function ChoiceListEditor({
  options,
  onChange,
}: {
  options: string[];
  onChange: (options: string[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    if (focusRow.current === null) return;
    const inputs = list.current?.querySelectorAll<HTMLInputElement>("input");
    inputs?.item(focusRow.current)?.focus();
    focusRow.current = null;
  }, [options.length]);

  function add() {
    if (options.length >= MAX_CHOICES) return;
    focusRow.current = options.length;
    onChange([...options, ""]);
  }
  function move(index: number, target: number) {
    const next = [...options];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChange(next);
  }
  return (
    <fieldset className="forms-choice-editor">
      <legend>Choices</legend>
      <ol ref={list}>
        {options.map((option, index) => (
          <li key={index}>
            <input
              aria-label={`Choice ${index + 1}`}
              value={option}
              maxLength={160}
              placeholder={`Choice ${index + 1}`}
              onChange={(event) =>
                onChange(
                  options.map((current, position) =>
                    position === index ? event.target.value : current,
                  ),
                )
              }
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                add();
              }}
            />
            <button
              type="button"
              className="forms-icon-button"
              disabled={index === 0}
              aria-label={`Move choice ${index + 1} up`}
              title="Move up"
              onClick={() => move(index, index - 1)}
            >
              <Icon name="up" />
            </button>
            <button
              type="button"
              className="forms-icon-button"
              disabled={index === options.length - 1}
              aria-label={`Move choice ${index + 1} down`}
              title="Move down"
              onClick={() => move(index, index + 1)}
            >
              <Icon name="down" />
            </button>
            <button
              type="button"
              className="forms-icon-button"
              disabled={options.length <= 1}
              aria-label={`Delete choice ${index + 1}`}
              title="Delete choice"
              onClick={() =>
                onChange(options.filter((_, position) => position !== index))
              }
            >
              <Icon name="trash" />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="button button-outline"
        disabled={options.length >= MAX_CHOICES}
        onClick={add}
      >
        <Icon name="plus" />
        Add choice
      </button>
      {options.length >= MAX_CHOICES && (
        <p className="field-help">A question can have up to 30 choices.</p>
      )}
    </fieldset>
  );
}
