"use client";

import { Icon } from "@/ui/icon";
import { dependentQuestions } from "../form_dependencies";
import type { FormField } from "../form_schemas";

/** The questions that depend on this answer, and a quick way to add one. */
export function FollowUps({
  field,
  fields,
  full,
  onSelect,
  onFollowUp,
}: {
  field: FormField;
  fields: FormField[];
  full: boolean;
  onSelect: (id: string) => void;
  onFollowUp: () => void;
}) {
  const followUps = dependentQuestions(field.id, fields);
  return (
    <section className="forms-follow-ups">
      {followUps.length > 0 && (
        <>
          <h3>Follow-up questions</h3>
          <ul>
            {followUps.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="inline-button"
                  onClick={() => onSelect(item.id)}
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        className="button button-outline"
        disabled={full}
        title="Ask something more only for a certain answer to this question"
        onClick={onFollowUp}
      >
        <Icon name="plus" />
        Add a follow-up question
      </button>
    </section>
  );
}
