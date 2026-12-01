import { z } from "zod";
import { hasOptions, type AnswerValue } from "./form_elements";
import type { FormField } from "./form_schemas";

/*
 * Friendly wording for an answer the server would reject, shown beside the
 * question before sending. The server remains the authority (form_answers.ts);
 * these checks mirror its rules so visitors are told what to change.
 */

function missing(field: FormField): string {
  switch (field.type) {
    case "email":
      return "Enter your email address.";
    case "phone":
      return "Enter your phone number.";
    case "choice":
    case "radio":
      return "Choose an option.";
    case "multiselect":
      return "Choose at least one option.";
    case "checkbox":
    case "consent":
      return "Tick this box to continue.";
    case "rating":
      return "Choose a rating.";
    case "date":
      return "Choose a date.";
    case "time":
      return "Choose a time.";
    case "number":
      return "Enter a number.";
    default:
      return "Please fill this in.";
  }
}

function numberRange(field: FormField): string {
  const { minimum, maximum } = field.validation ?? {};
  if (minimum !== undefined && maximum !== undefined)
    return `Enter a number from ${minimum} to ${maximum}.`;
  if (minimum !== undefined) return `Enter ${minimum} or more.`;
  return `Enter ${maximum} or less.`;
}

/** The problem with one visible question's answer, or null when it is fine. */
export function answerProblem(
  field: FormField,
  value: AnswerValue | undefined,
  required: boolean,
): string | null {
  if (field.type === "multiselect")
    return required && !(Array.isArray(value) && value.length)
      ? missing(field)
      : null;
  if (field.type === "checkbox" || field.type === "consent")
    return required && value !== true ? missing(field) : null;
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return required ? missing(field) : null;
  const limits = field.validation ?? {};
  if (text.length < (limits.minLength ?? 0))
    return `Write at least ${limits.minLength} characters.`;
  if (text.length > (limits.maxLength ?? Infinity))
    return `Use ${limits.maxLength} characters or fewer.`;
  switch (field.type) {
    case "email":
      // The same rule the server applies, so nothing passes here and fails there.
      return z.email().safeParse(text).success
        ? null
        : "Enter an email address like name@example.org.";
    case "phone":
      return /^[+\d().\s-]{3,80}$/.test(text)
        ? null
        : "Use digits, spaces and + ( ) - only.";
    case "url": {
      const url = URL.canParse(text) ? new URL(text) : null;
      return url &&
        ["https:", "http:"].includes(url.protocol) &&
        !url.username &&
        !url.password
        ? null
        : "Enter a full web address starting with https://";
    }
    case "number": {
      if (
        !/^-?(?:\d+\.?\d*|\.\d+)$/.test(text) ||
        !Number.isFinite(Number(text))
      )
        return "Enter a number using digits only.";
      return Number(text) < (limits.minimum ?? -Infinity) ||
        Number(text) > (limits.maximum ?? Infinity)
        ? numberRange(field)
        : null;
    }
    case "date": {
      const date = new Date(`${text}T00:00:00.000Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(text) &&
        Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === text
        ? null
        : "Enter a real date.";
    }
    case "time":
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(text)
        ? null
        : "Enter a time like 18:30.";
    default:
      return hasOptions(field.type) && !field.options.includes(text)
        ? missing(field)
        : null;
  }
}
