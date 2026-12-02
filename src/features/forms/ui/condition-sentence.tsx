"use client";

import { useEffect, useRef, useState } from "react";
import type { FormField } from "../form_schemas";
import type { RuleGroup } from "../form_logic";
import {
  blankConditionRow,
  comparisonsOffered,
  groupFromRows,
  MAX_CONDITION_ROWS,
  missingFromRow,
  rowsFromGroup,
  startingRow,
  type ConditionRow,
} from "../form_condition_rows";
import { Icon } from "@/ui/icon";

/**
 * A condition written as a sentence to fill in: "Show this question when
 * [question] [is filled in]". Only complete lines reach the form, so a
 * half-written condition is never saved.
 */
export function ConditionSentence({
  lead,
  value,
  earlier,
  disabled = false,
  focusFirst = false,
  onChange,
  onClose,
}: {
  /** How the sentence starts, for example "Show this question when". */
  lead: string;
  value: RuleGroup | undefined;
  /** The questions before this one; a condition can only use those. */
  earlier: FormField[];
  disabled?: boolean;
  /** Just opened by the author: the keyboard continues in the first box. */
  focusFirst?: boolean;
  onChange: (next: RuleGroup | undefined) => void;
  /** The author removed the last line. */
  onClose: () => void;
}) {
  const external = JSON.stringify(value ?? null);
  const [held, setHeld] = useState(() => ({
    rows: rowsFromGroup(value, earlier),
    mode: value?.mode ?? ("all" as RuleGroup["mode"]),
    synced: external,
  }));
  let state = held;
  // Undo, or a reworded choice, changed the stored condition from outside.
  if (state.synced !== external) {
    state = {
      rows: rowsFromGroup(value, earlier),
      mode: value?.mode ?? "all",
      synced: external,
    };
    setHeld(state);
  }
  const box = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(focusFirst ? 0 : null);
  useEffect(() => {
    if (focusRow.current === null) return;
    box.current
      ?.querySelectorAll<HTMLSelectElement>('select[data-part="question"]')
      .item(focusRow.current)
      ?.focus();
    focusRow.current = null;
  }, [state.rows.length]);

  function update(rows: ConditionRow[], mode = state.mode) {
    const group = groupFromRows(mode, rows, earlier);
    const synced = JSON.stringify(group ?? null);
    setHeld({ rows, mode, synced });
    if (synced !== external) onChange(group);
  }
  function setRow(index: number, row: ConditionRow) {
    update(state.rows.map((item, i) => (i === index ? row : item)));
  }
  function removeRow(index: number) {
    const rows = state.rows.filter((_, i) => i !== index);
    if (rows.length) {
      update(rows);
      return;
    }
    if (value) onChange(undefined);
    onClose();
  }

  const sources = state.rows.map((row) =>
    earlier.find((field) => field.id === row.fieldId),
  );
  const missing = state.rows.map((row, index) =>
    missingFromRow(row, sources[index]),
  );
  const firstMissing = missing.find((item) => item !== null);
  return (
    <div className="form-condition" ref={box} role="group" aria-label={lead}>
      <p className="form-condition-lead">{lead}</p>
      {state.rows.map((row, index) => {
        const source = sources[index];
        const offered = source ? comparisonsOffered(source, row.key) : [];
        const comparison = offered.find((item) => item.key === row.key);
        const name = `condition ${index + 1}`;
        return (
          <div
            className="form-condition-row"
            key={index}
            data-incomplete={missing[index] !== null}
          >
            {index === 0 ? null : index === 1 ? (
              <select
                className="form-condition-join"
                aria-label="And or or"
                disabled={disabled}
                value={state.mode}
                onChange={(event) =>
                  update(state.rows, event.target.value as RuleGroup["mode"])
                }
              >
                <option value="all">and</option>
                <option value="any">or</option>
              </select>
            ) : (
              <span className="form-condition-word">
                {state.mode === "all" ? "and" : "or"}
              </span>
            )}
            <select
              data-part="question"
              aria-label={`Question for ${name}`}
              disabled={disabled}
              value={source ? row.fieldId : ""}
              onChange={(event) => {
                const target = earlier.find(
                  (field) => field.id === event.target.value,
                );
                if (target) setRow(index, startingRow(target));
              }}
            >
              {!source && (
                <option value="">
                  {row.fieldId ? "a question that was removed" : "a question…"}
                </option>
              )}
              {earlier.map((field) => (
                <option key={field.id} value={field.id}>
                  {field.label}
                </option>
              ))}
            </select>
            {source && (
              <select
                aria-label={`Comparison for ${name}`}
                disabled={disabled}
                value={comparison ? row.key : ""}
                onChange={(event) =>
                  setRow(index, { ...row, key: event.target.value })
                }
              >
                {!comparison && <option value="">choose…</option>}
                {offered.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            )}
            {source && comparison?.needs === "choice" && (
              <select
                aria-label={`Answer for ${name}`}
                disabled={disabled}
                value={source.options.includes(row.value) ? row.value : ""}
                onChange={(event) =>
                  setRow(index, { ...row, value: event.target.value })
                }
              >
                {!source.options.includes(row.value) && (
                  <option value="">an answer…</option>
                )}
                {source.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            )}
            {source &&
              comparison &&
              ["text", "number", "date", "time"].includes(comparison.needs) && (
                <input
                  aria-label={`Answer for ${name}`}
                  disabled={disabled}
                  type={comparison.needs === "text" ? "text" : comparison.needs}
                  step={comparison.needs === "number" ? "any" : undefined}
                  maxLength={1000}
                  placeholder={
                    comparison.needs === "number" ? "a number" : "an answer"
                  }
                  value={row.value}
                  onChange={(event) =>
                    setRow(index, { ...row, value: event.target.value })
                  }
                />
              )}
            <button
              type="button"
              className="forms-icon-button"
              disabled={disabled}
              aria-label={`Remove ${name}`}
              title="Remove"
              onClick={() => removeRow(index)}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
      <div className="form-condition-foot">
        {firstMissing ? (
          <span className="form-condition-hint" role="status">
            To finish this condition, {firstMissing}.
          </span>
        ) : (
          state.rows.length < MAX_CONDITION_ROWS && (
            <button
              type="button"
              className="inline-button"
              disabled={disabled}
              onClick={() => {
                focusRow.current = state.rows.length;
                update([...state.rows, blankConditionRow]);
              }}
            >
              Add “and” or “or”
            </button>
          )
        )}
      </div>
    </div>
  );
}
