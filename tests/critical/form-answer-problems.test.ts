import { expect, it } from "vitest";
import { answerProblem } from "../../src/features/forms/form_answer_problems";
import { validateAnswers } from "../../src/features/forms/form_answers";
import {
  formDefinitionSchema,
  type FormField,
} from "../../src/features/forms/form_schemas";

function question(
  type: FormField["type"],
  extra: Partial<FormField> = {},
): FormField {
  return {
    id: "answer",
    type,
    label: "Answer",
    description: "",
    required: true,
    options: [],
    condition: null,
    ...extra,
  };
}

/** The server's verdict for one answer to a one-question form. */
function accepted(field: FormField, value: string | boolean | string[]) {
  const definition = formDefinitionSchema.parse({
    title: "Synthetic",
    fields: [field],
  });
  try {
    validateAnswers(definition, { answer: value });
    return true;
  } catch {
    return false;
  }
}

it("C05 messages beside a question agree with what the server accepts", () => {
  const cases: [FormField, string | boolean | string[], boolean][] = [
    [question("text"), "", false],
    [question("text"), "  ", false],
    [question("text"), "Synthetic", true],
    [question("text", { required: false }), "", true],
    [question("text", { validation: { minLength: 5 } }), "abc", false],
    [question("email"), "synthetic@", false],
    [question("email"), "synthetic@example.test", true],
    [question("email"), "jean,dupont@example.lu", false],
    [question("email"), "jérôme@example.fr", false],
    [question("email"), "jean@example.lu.", false],
    [question("phone"), "call me", false],
    [question("phone"), "+352 621 000 111", true],
    [question("url"), "example.test", false],
    [question("url"), "https://example.test/page", true],
    [question("number"), "ten", false],
    [
      question("number", { validation: { minimum: 1, maximum: 20 } }),
      "0",
      false,
    ],
    [
      question("number", { validation: { minimum: 1, maximum: 20 } }),
      "4",
      true,
    ],
    [question("date"), "2026-02-30", false],
    [question("date"), "2026-02-28", true],
    [question("time"), "25:00", false],
    [question("time"), "18:30", true],
    [question("rating"), "", false],
    [question("rating"), "4", true],
    [question("choice", { options: ["Yes", "No"] }), "", false],
    [question("choice", { options: ["Yes", "No"] }), "Yes", true],
    [question("multiselect", { options: ["One", "Two"] }), [], false],
    [question("multiselect", { options: ["One", "Two"] }), ["Two"], true],
    [question("consent"), false, false],
    [question("consent"), true, true],
    [question("checkbox", { required: false }), false, true],
  ];
  for (const [field, value, fine] of cases) {
    const label = `${field.type} ${JSON.stringify(value)}`;
    expect(accepted(field, value), `server: ${label}`).toBe(fine);
    expect(
      answerProblem(field, value, field.required) === null,
      `message: ${label}`,
    ).toBe(fine);
  }
  expect(answerProblem(question("email"), "synthetic@", true)).toBe(
    "Enter an email address like name@example.org.",
  );
  expect(
    answerProblem(
      question("number", { validation: { minimum: 1, maximum: 20 } }),
      "40",
      true,
    ),
  ).toBe("Enter a number from 1 to 20.");
});
