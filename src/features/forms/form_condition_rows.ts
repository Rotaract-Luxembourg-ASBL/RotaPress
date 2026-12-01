import { hasOptions } from "./form_elements";
import type { Rule, RuleGroup } from "./form_logic";
import type { FormField } from "./form_schemas";

/*
 * A condition as the form author fills it in: one sentence per row. A row
 * becomes a stored rule only once it is complete, so a form never carries a
 * condition that waits for an answer nobody typed. The server still validates
 * every stored rule.
 */

export const MAX_CONDITION_ROWS = 6;

/** What the author must still give after choosing a comparison. */
type Needs = "nothing" | "text" | "choice" | "number" | "date" | "time";

export type Comparison = {
  key: string;
  label: string;
  operator: Rule["operator"];
  /** A tick box compares with ticked or not ticked, never with typed text. */
  ticked?: boolean;
  needs: Needs;
};

export type ConditionRow = {
  /** The earlier question, or "" until one is chosen. */
  fieldId: string;
  /** One of the comparisons offered for that question, or "". */
  key: string;
  /** The answer as typed or chosen; unused when nothing is needed. */
  value: string;
};

export const blankConditionRow: ConditionRow = {
  fieldId: "",
  key: "",
  value: "",
};

const filledIn: Comparison = {
  key: "answered",
  label: "is filled in",
  operator: "answered",
  needs: "nothing",
};
const empty: Comparison = {
  key: "not_answered",
  label: "is empty",
  operator: "not_answered",
  needs: "nothing",
};
const is = (needs: Needs): Comparison[] => [
  { key: "equals", label: "is", operator: "equals", needs },
  { key: "not_equals", label: "is not", operator: "not_equals", needs },
];

/** The comparisons that make sense for an earlier question, most common first. */
export function comparisonsFor(source: FormField): Comparison[] {
  if (source.type === "checkbox" || source.type === "consent")
    return [
      {
        key: "ticked",
        label: "is ticked",
        operator: "equals",
        ticked: true,
        needs: "nothing",
      },
      {
        key: "not_ticked",
        label: "is not ticked",
        operator: "equals",
        ticked: false,
        needs: "nothing",
      },
    ];
  if (source.type === "multiselect")
    return [
      {
        key: "contains",
        label: "includes",
        operator: "contains",
        needs: "choice",
      },
      {
        key: "not_contains",
        label: "does not include",
        operator: "not_contains",
        needs: "choice",
      },
      filledIn,
      empty,
    ];
  if (hasOptions(source.type)) return [...is("choice"), filledIn, empty];
  if (source.type === "number" || source.type === "rating")
    return [
      filledIn,
      empty,
      ...is("number"),
      {
        key: "greater_than",
        label: "is more than",
        operator: "greater_than",
        needs: "number",
      },
      {
        key: "less_than",
        label: "is less than",
        operator: "less_than",
        needs: "number",
      },
    ];
  if (source.type === "date" || source.type === "time")
    return [filledIn, empty, ...is(source.type)];
  return [
    filledIn,
    empty,
    ...is("text"),
    {
      key: "contains",
      label: "contains",
      operator: "contains",
      needs: "text",
    },
  ];
}

/** The comparison a row starts with once its question is chosen. */
export function startingRow(source: FormField): ConditionRow {
  return { fieldId: source.id, key: comparisonsFor(source)[0].key, value: "" };
}

const legacyLabels: Partial<Record<Rule["operator"], string>> = {
  equals: "is",
  not_equals: "is not",
  contains: "contains",
  not_contains: "does not include",
  greater_than: "is more than",
  less_than: "is less than",
};

/**
 * The comparisons to offer in a row. A stored rule that uses a comparison no
 * longer offered for its question keeps it, so editing beside it loses nothing.
 */
export function comparisonsOffered(
  source: FormField,
  currentKey: string,
): Comparison[] {
  const offered = comparisonsFor(source);
  if (!currentKey.startsWith("kept:")) return offered;
  const operator = currentKey.slice(5) as Rule["operator"];
  return [
    ...offered,
    {
      key: currentKey,
      label: legacyLabels[operator] ?? "is",
      operator,
      needs: "text",
    },
  ];
}

function comparisonOf(
  row: ConditionRow,
  source: FormField | undefined,
): Comparison | undefined {
  return source
    ? comparisonsOffered(source, row.key).find((item) => item.key === row.key)
    : undefined;
}

/** The stored rule for a row, or null while the row is not complete. */
export function ruleFromRow(
  row: ConditionRow,
  source: FormField | undefined,
): Rule | null {
  const comparison = comparisonOf(row, source);
  if (!source || !comparison) return null;
  const base = { fieldId: source.id, operator: comparison.operator };
  if (comparison.ticked !== undefined)
    return { ...base, value: comparison.ticked };
  if (comparison.needs === "nothing") return base;
  const value = row.value.trim();
  if (!value) return null;
  if (comparison.needs === "choice" && !source.options.includes(value))
    return null;
  if (comparison.needs === "number" && !Number.isFinite(Number(value)))
    return null;
  return { ...base, value };
}

/** What a row still needs, in words, or null when it is complete. */
export function missingFromRow(
  row: ConditionRow,
  source: FormField | undefined,
): string | null {
  if (!source) return "choose a question";
  const comparison = comparisonOf(row, source);
  if (!comparison) return "choose how to compare the answer";
  if (ruleFromRow(row, source)) return null;
  return comparison.needs === "choice"
    ? "choose an answer"
    : comparison.needs === "number"
      ? "type a number"
      : comparison.needs === "date"
        ? "choose a date"
        : comparison.needs === "time"
          ? "choose a time"
          : "type an answer";
}

/** The row that shows a stored rule; unknown comparisons stay as they are. */
export function rowFromRule(
  rule: Rule,
  source: FormField | undefined,
): ConditionRow {
  const offered = source ? comparisonsFor(source) : [];
  const match =
    typeof rule.value === "boolean"
      ? offered.find(
          (item) =>
            item.ticked === ((rule.operator === "equals") === rule.value),
        )
      : offered.find(
          (item) =>
            item.ticked === undefined && item.operator === rule.operator,
        );
  return {
    fieldId: rule.fieldId,
    key:
      match?.key ??
      (source && typeof rule.value === "string" ? `kept:${rule.operator}` : ""),
    value: typeof rule.value === "string" ? rule.value : "",
  };
}

export function rowsFromGroup(
  group: RuleGroup | undefined,
  earlier: FormField[],
): ConditionRow[] {
  return group
    ? group.rules.map((rule) =>
        rowFromRule(
          rule,
          earlier.find((field) => field.id === rule.fieldId),
        ),
      )
    : [blankConditionRow];
}

/** Only complete rows are kept; no complete row means no condition at all. */
export function groupFromRows(
  mode: RuleGroup["mode"],
  rows: ConditionRow[],
  earlier: FormField[],
): RuleGroup | undefined {
  const rules = rows
    .map((row) =>
      ruleFromRow(
        row,
        earlier.find((field) => field.id === row.fieldId),
      ),
    )
    .filter((rule): rule is Rule => rule !== null)
    .slice(0, MAX_CONDITION_ROWS);
  return rules.length ? { mode, rules } : undefined;
}
