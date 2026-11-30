import type { FormAnswers, FormDefinition } from "./form_schemas";

/**
 * Where a thank-you email goes: the first email question the visitor answered.
 * Call it with validated answers only, so the address has passed the server's
 * checks and hidden questions are already excluded.
 */
export function thankYouRecipient(
  definition: FormDefinition,
  answers: FormAnswers,
): string | null {
  for (const field of definition.fields) {
    const value = answers[field.id];
    if (field.type === "email" && typeof value === "string" && value.trim())
      return value.trim().toLowerCase();
  }
  return null;
}
