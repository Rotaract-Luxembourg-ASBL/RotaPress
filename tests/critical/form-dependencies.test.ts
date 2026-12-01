import { expect, it } from "vitest";
import {
  applyQuestionChange,
  conditionSummary,
  dependentQuestions,
  followUpQuestion,
} from "../../src/features/forms/form_dependencies";
import { formDefinitionSchema } from "../../src/features/forms/form_schemas";
import { templateDefinition } from "../../src/features/forms/form_templates";

it("C05 builder keeps conditions valid when a question they use changes", () => {
  const volunteer = templateDefinition("volunteer");
  const fields = volunteer.fields;
  const source = fields.findIndex((field) => field.id === "interest");
  const followUp = fields.find((field) => field.id === "other_interest")!;
  expect(conditionSummary(followUp, fields)).toEqual([
    "Shown only when “How would you like to help?” is “Something else”.",
  ]);
  expect(
    dependentQuestions("interest", fields).map((field) => field.id),
  ).toEqual(["other_interest"]);

  // Rewording a choice carries the condition that uses it along.
  const reworded = applyQuestionChange(fields, source, {
    ...fields[source],
    options: fields[source].options.map((option) =>
      option === "Something else" ? "Another idea" : option,
    ),
  });
  if ("problem" in reworded) throw new Error(reworded.problem);
  expect(
    reworded.fields.find((field) => field.id === "other_interest")?.condition,
  ).toEqual({ fieldId: "interest", equals: "Another idea" });
  expect(
    formDefinitionSchema.safeParse({ ...volunteer, fields: reworded.fields })
      .success,
  ).toBe(true);

  // Emptying a used choice is refused; an unused one may be cleared and retyped.
  const emptied = (choice: string) =>
    applyQuestionChange(fields, source, {
      ...fields[source],
      options: fields[source].options.map((option) =>
        option === choice ? "" : option,
      ),
    });
  expect(emptied("Something else")).toEqual({
    problem:
      "The choice “Something else” decides whether “Tell us how you would like to help” is shown or required. Type its new wording over it, or change that condition first.",
  });
  expect("fields" in emptied("Event support")).toBe(true);

  // Deleting that choice, or changing how the answer is compared, is refused.
  const deleted = applyQuestionChange(fields, source, {
    ...fields[source],
    options: fields[source].options.slice(0, -1),
  });
  expect(deleted).toEqual({
    problem:
      "The choice “Something else” decides whether “Tell us how you would like to help” is shown or required. Change that condition before deleting the choice.",
  });
  expect(
    "problem" in
      applyQuestionChange(fields, source, {
        ...fields[source],
        type: "text",
        options: [],
      }),
  ).toBe(true);
  // A dropdown may become "choose one": the stored comparison still applies.
  expect(
    "fields" in
      applyQuestionChange(fields, source, { ...fields[source], type: "radio" }),
  ).toBe(true);

  // Rule groups follow a reworded choice as well, including "includes".
  const newsletter = templateDefinition("newsletter");
  const interests = newsletter.fields.findIndex(
    (field) => field.id === "interests",
  );
  const withFollowUp = [
    ...newsletter.fields.slice(0, interests + 1),
    followUpQuestion(newsletter.fields[interests], "more"),
    ...newsletter.fields.slice(interests + 1),
  ];
  expect(
    formDefinitionSchema.safeParse({ ...newsletter, fields: withFollowUp })
      .success,
  ).toBe(true);
  expect(conditionSummary(withFollowUp[interests + 1], withFollowUp)).toEqual([
    "Shown only when “News you are interested in” includes “Volunteering”.",
  ]);
  const renamed = applyQuestionChange(withFollowUp, interests, {
    ...withFollowUp[interests],
    options: ["Club news", "Events", "Helping out"],
  });
  if ("problem" in renamed) throw new Error(renamed.problem);
  expect(renamed.fields[interests + 1].visibility?.rules[0].value).toBe(
    "Helping out",
  );

  // Follow-ups to a tick box and to a free-text answer use rules the server accepts.
  for (const template of ["feedback", "contact"] as const) {
    const definition = templateDefinition(template);
    const index = definition.fields.findIndex((field) =>
      template === "feedback" ? field.id === "follow_up" : field.id === "name",
    );
    const next = [
      ...definition.fields.slice(0, index + 1),
      followUpQuestion(definition.fields[index], "more"),
      ...definition.fields.slice(index + 1),
    ];
    expect(
      formDefinitionSchema.safeParse({ ...definition, fields: next }).success,
    ).toBe(true);
  }
});
