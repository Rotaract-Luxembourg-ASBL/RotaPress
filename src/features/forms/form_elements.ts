/** Shared element semantics; layout elements never become submitted answers. */
export const MAX_FORM_ELEMENTS = 60;
export const isContentElement = (type: string) =>
  type === "heading" || type === "page_break";
export const hasOptions = (type: string) =>
  ["choice", "radio", "multiselect"].includes(type);
export type AnswerValue = string | boolean | string[];
export function answerText(value: AnswerValue | undefined): string {
  return Array.isArray(value)
    ? value.join("; ")
    : typeof value === "boolean"
      ? value
        ? "Yes"
        : "No"
      : (value ?? "");
}

const counted = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;
/** Counts the questions of a form, without its headings and page breaks. */
export function questionCount(fields: { type: string }[]): string {
  return counted(
    fields.filter((field) => !isContentElement(field.type)).length,
    "question",
  );
}
/** "6 questions · 2 pages", as shown wherever a form is summarized. */
export function formSizeSummary(fields: { type: string }[]): string {
  return `${questionCount(fields)} · ${counted(
    1 + fields.filter((field) => field.type === "page_break").length,
    "page",
  )}`;
}
