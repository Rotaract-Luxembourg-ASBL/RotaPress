import { expect, it } from "vitest";
import {
  blankConditionRow,
  comparisonsFor,
  groupFromRows,
  missingFromRow,
  rowsFromGroup,
  startingRow,
  type ConditionRow,
} from "../../src/features/forms/form_condition_rows";
import { conditionSummary } from "../../src/features/forms/form_dependencies";
import {
  formDefinitionSchema,
  type FormField,
} from "../../src/features/forms/form_schemas";

const question = (
  id: string,
  type: FormField["type"],
  options: string[] = [],
): FormField => ({
  id,
  type,
  label: `Question ${id}`,
  description: "",
  required: false,
  options,
  condition: null,
});

const earlier = [
  question("name", "text"),
  question("help", "choice", ["Events", "Something else"]),
  question("topics", "multiselect", ["News", "Projects"]),
  question("reply", "checkbox"),
  question("guests", "number"),
  question("day", "date"),
];
const source = (id: string) => earlier.find((field) => field.id === id)!;

it("C05 a condition becomes part of the form only once it is complete", () => {
  // Nothing chosen yet, a question without its answer, an answer that is only
  // spaces, a choice that does not exist and a word where a number belongs.
  const unfinished: ConditionRow[] = [
    blankConditionRow,
    { fieldId: "name", key: "equals", value: "" },
    { fieldId: "name", key: "contains", value: "   " },
    { fieldId: "help", key: "equals", value: "" },
    { fieldId: "help", key: "equals", value: "Not a choice" },
    { fieldId: "topics", key: "contains", value: "" },
    { fieldId: "guests", key: "greater_than", value: "many" },
    { fieldId: "day", key: "equals", value: "" },
    { fieldId: "removed", key: "answered", value: "" },
  ];
  for (const row of unfinished) {
    expect(groupFromRows("all", [row], earlier)).toBeUndefined();
    expect(
      missingFromRow(
        row,
        earlier.find((field) => field.id === row.fieldId),
      ),
    ).toEqual(expect.any(String));
  }
  expect(
    missingFromRow(
      { fieldId: "name", key: "equals", value: "" },
      source("name"),
    ),
  ).toBe("type an answer");
  expect(
    missingFromRow(
      { fieldId: "help", key: "equals", value: "" },
      source("help"),
    ),
  ).toBe("choose an answer");

  // An unfinished line beside a finished one is left out, not saved empty.
  expect(
    groupFromRows(
      "any",
      [
        { fieldId: "help", key: "equals", value: "Something else" },
        { fieldId: "name", key: "equals", value: "" },
      ],
      earlier,
    ),
  ).toEqual({
    mode: "any",
    rules: [{ fieldId: "help", operator: "equals", value: "Something else" }],
  });
});

it("C05 every comparison the builder offers is one the server accepts", () => {
  const answers: Record<string, string> = {
    text: "Sam",
    number: "3",
    date: "2027-01-15",
    time: "18:30",
  };
  for (const field of earlier) {
    const offered = comparisonsFor(field);
    // A question starts with a comparison that needs no typing where one exists.
    expect(startingRow(field)).toEqual({
      fieldId: field.id,
      key: offered[0].key,
      value: "",
    });
    for (const comparison of offered) {
      const row = {
        fieldId: field.id,
        key: comparison.key,
        value:
          comparison.needs === "choice"
            ? field.options[0]
            : (answers[comparison.needs] ?? ""),
      };
      const group = groupFromRows("all", [row], earlier);
      expect(group, `${field.type} ${comparison.label}`).toBeDefined();
      const dependent = { ...question("more", "text"), visibility: group };
      const parsed = formDefinitionSchema.safeParse({
        title: "Synthetic conditions",
        fields: [...earlier, dependent],
      });
      expect(
        parsed.success,
        `${field.type} ${comparison.label}: ${parsed.success ? "" : parsed.error.issues[0].message}`,
      ).toBe(true);
      // What was stored reads back as the same line.
      expect(rowsFromGroup(group, earlier)).toEqual([
        { ...row, value: comparison.needs === "nothing" ? "" : row.value },
      ]);
    }
  }
  expect(comparisonsFor(source("reply")).map((item) => item.label)).toEqual([
    "is ticked",
    "is not ticked",
  ]);
  expect(comparisonsFor(source("name"))[0].label).toBe("is filled in");
});

it("C05 a stored condition without its answer is neither shown nor kept", () => {
  // Forms saved before this rule could hold a condition with an empty answer.
  const stored = {
    ...question("more", "text"),
    visibility: {
      mode: "all" as const,
      rules: [{ fieldId: "name", operator: "equals" as const, value: "" }],
    },
  };
  expect(conditionSummary(stored, [...earlier, stored])).toEqual([]);
  const rows = rowsFromGroup(stored.visibility, earlier);
  expect(missingFromRow(rows[0], source("name"))).toBe("type an answer");
  expect(groupFromRows("all", rows, earlier)).toBeUndefined();

  // A comparison the builder no longer offers for a question is kept as it is.
  const kept = {
    mode: "all" as const,
    rules: [{ fieldId: "help", operator: "contains" as const, value: "thing" }],
  };
  const keptRows = rowsFromGroup(kept, earlier);
  expect(groupFromRows("all", keptRows, earlier)).toEqual(kept);

  const filled = {
    ...question("more", "text"),
    visibility: {
      mode: "all" as const,
      rules: [{ fieldId: "name", operator: "answered" as const }],
    },
  };
  expect(conditionSummary(filled, [...earlier, filled])).toEqual([
    "Shown when “Question name” is filled in",
  ]);
});
