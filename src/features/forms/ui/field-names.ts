import type { FormField } from "../form_schemas";

type FieldType = FormField["type"];

/** Plain names for what a visitor is asked to do. */
export const fieldLabels: Record<FieldType, string> = {
  text: "Short text",
  textarea: "Long text",
  email: "Email",
  phone: "Phone",
  url: "Website link",
  choice: "Dropdown",
  radio: "Choose one",
  multiselect: "Checkboxes",
  checkbox: "Tick box",
  rating: "Rating",
  number: "Number",
  date: "Date",
  time: "Time",
  consent: "Consent",
  heading: "Heading and text",
  page_break: "New page",
};

export const fieldHints: Record<FieldType, string> = {
  text: "A name or a few words",
  textarea: "A message or a longer answer",
  email: "An email address to reply to",
  phone: "A telephone number",
  url: "A website or profile link",
  choice: "Pick one from a list that opens",
  radio: "Pick one of the options shown",
  multiselect: "Tick every option that applies",
  checkbox: "One box to tick for yes",
  rating: "A score from 1 to 5 or 10",
  number: "A number, with limits if you like",
  date: "Pick a day",
  time: "Pick a time of day",
  consent: "Agree to your exact wording",
  heading: "Introduce the next questions",
  page_break: "Continue on another step",
};

export const fieldGroups: { title: string; types: FieldType[] }[] = [
  {
    title: "Text and contact details",
    types: ["text", "textarea", "email", "phone", "url"],
  },
  {
    title: "Choices",
    types: ["radio", "multiselect", "choice", "checkbox", "consent"],
  },
  { title: "Numbers and dates", types: ["number", "rating", "date", "time"] },
  { title: "Text and pages", types: ["heading", "page_break"] },
];

/** The wording a new question starts with, ready to be replaced. */
export const newQuestionLabels: Record<FieldType, string> = {
  text: "Your answer",
  textarea: "Your message",
  email: "Your email",
  phone: "Phone number",
  url: "Website",
  choice: "Choose an option",
  radio: "Choose one",
  multiselect: "Choose all that apply",
  checkbox: "Yes, please",
  rating: "Your rating",
  number: "Number",
  date: "Date",
  time: "Time",
  consent: "I agree to be contacted about this form.",
  heading: "Section heading",
  page_break: "Next step",
};

/** What the main text of each item is called in the editor. */
export function labelName(type: FieldType): string {
  return type === "heading"
    ? "Heading"
    : type === "page_break"
      ? "Page title"
      : type === "consent"
        ? "Consent wording"
        : "Question";
}

const textTypes: FieldType[] = [
  "text",
  "textarea",
  "email",
  "phone",
  "url",
  "number",
];
export const acceptsPlaceholder = (type: FieldType) => textTypes.includes(type);
