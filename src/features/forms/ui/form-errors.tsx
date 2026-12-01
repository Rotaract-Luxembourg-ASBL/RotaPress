"use client";

import { useEffect, useId, useRef, useState } from "react";
import { answerProblem } from "../form_answer_problems";
import { isContentElement } from "../form_elements";
import type { FormField } from "../form_schemas";
import { resolveFields, type FormAnswers } from "./public-fields";

export type AnswerErrors = Record<string, string>;

/** Moves to a question's control; a group of options focuses its first one. */
export function focusQuestion(idPrefix: string, fieldId: string) {
  const target = document.getElementById(`${idPrefix}-${fieldId}`);
  (target?.matches("input, select, textarea")
    ? target
    : target?.querySelector<HTMLElement>("input")
  )?.focus();
}

/**
 * Problems are worked out from the current answers, so a message disappears as
 * soon as its answer is fixed. A question shows its problem once the visitor
 * has tried to continue past it, or has left it with something typed in.
 */
export function useAnswerErrors(fields: FormField[], answers: FormAnswers) {
  const [flagged, setFlagged] = useState<ReadonlySet<string>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const summary = useRef<HTMLDivElement>(null);
  const problems: AnswerErrors = {};
  for (const field of resolveFields(fields, answers)) {
    if (isContentElement(field.type)) continue;
    const problem = answerProblem(field, answers[field.id], field.required);
    if (problem) problems[field.id] = problem;
  }
  const errors: AnswerErrors = Object.fromEntries(
    Object.entries(problems).filter(([id]) => flagged.has(id)),
  );
  // After a refused attempt, the list of problems takes focus so it is read out.
  useEffect(() => {
    if (attempt) summary.current?.focus();
  }, [attempt]);
  return {
    errors,
    summary,
    /** The list of problems appears once the visitor has tried to continue. */
    attempted: attempt > 0,
    /** True when every question on this page can be sent. */
    check(pageIds: string[]): boolean {
      setFlagged(new Set([...flagged, ...pageIds]));
      if (!pageIds.some((id) => problems[id])) return true;
      setAttempt((value) => value + 1);
      return false;
    },
    touch(id: string) {
      const value = answers[id];
      if (typeof value === "string" && value.trim() && !flagged.has(id))
        setFlagged(new Set([...flagged, id]));
    },
    reset() {
      setFlagged(new Set());
      setAttempt(0);
    },
  };
}

/** The questions that still need attention on this page, each a shortcut. */
export function ErrorSummary({
  errors,
  fields,
  pageIds,
  idPrefix,
  summaryRef,
}: {
  errors: AnswerErrors;
  fields: FormField[];
  pageIds: string[];
  idPrefix: string;
  summaryRef: React.RefObject<HTMLDivElement | null>;
}) {
  const titleId = useId();
  const listed = fields.filter(
    (field) => pageIds.includes(field.id) && errors[field.id],
  );
  if (!listed.length) return null;
  // Focus alone announces it; a live region as well would be read twice.
  return (
    <div
      className="forms-error-summary"
      role="group"
      aria-labelledby={titleId}
      tabIndex={-1}
      ref={summaryRef}
    >
      <strong id={titleId}>
        {listed.length === 1
          ? "One answer needs your attention"
          : `${listed.length} answers need your attention`}
      </strong>
      <ul>
        {listed.map((field) => (
          <li key={field.id}>
            <button
              type="button"
              onClick={() => focusQuestion(idPrefix, field.id)}
            >
              {field.label}
            </button>
            : {errors[field.id]}
          </li>
        ))}
      </ul>
    </div>
  );
}
