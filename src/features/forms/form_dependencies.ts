import { hasOptions, isContentElement } from "./form_elements";
import type { Rule, RuleGroup } from "./form_logic";
import { ruleSources } from "./form_logic";
import type { FormField } from "./form_schemas";

/*
 * How questions depend on each other, in words a form author can read.
 * Authoring help only: the server validates and evaluates the stored rules.
 */

const quoted = (text: string) => `“${text}”`;

/** The legacy single condition and the rule group describe the same thing. */
export function visibilityRules(field: FormField): RuleGroup | undefined {
  return (
    field.visibility ??
    (field.condition
      ? {
          mode: "all",
          rules: [
            {
              fieldId: field.condition.fieldId,
              operator: "equals",
              value: field.condition.equals,
            },
          ],
        }
      : undefined)
  );
}

/** "is “Something else”", "is ticked", "is filled in". */
export function rulePhrase(rule: Rule, source?: FormField): string {
  const value = typeof rule.value === "string" ? quoted(rule.value) : "";
  switch (rule.operator) {
    case "answered":
      return "is filled in";
    case "not_answered":
      return "is empty";
    case "greater_than":
      return `is more than ${rule.value}`;
    case "less_than":
      return `is less than ${rule.value}`;
    case "contains":
      return `${source?.type === "multiselect" ? "includes" : "contains"} ${value}`;
    case "not_contains":
      return `does not include ${value}`;
    default:
      if (typeof rule.value === "boolean")
        return (rule.operator === "equals") === rule.value
          ? "is ticked"
          : "is not ticked";
      return `${rule.operator === "equals" ? "is" : "is not"} ${value}`;
  }
}

/** A rule that waits for an answer nobody typed says nothing worth showing. */
const hasItsAnswer = (rule: Rule) =>
  rule.operator === "answered" ||
  rule.operator === "not_answered" ||
  typeof rule.value === "boolean" ||
  Boolean(rule.value?.trim());

function groupSentence(group: RuleGroup, fields: FormField[]): string {
  return group.rules
    .filter(hasItsAnswer)
    .map((rule) => {
      const source = fields.find((field) => field.id === rule.fieldId);
      return `${quoted(source?.label ?? "a deleted question")} ${rulePhrase(rule, source)}`;
    })
    .join(group.mode === "all" ? " and " : " or ");
}

/** A short line for each of a question's own conditions, or none. */
export function conditionSummary(
  field: FormField,
  fields: FormField[],
): string[] {
  const shown = visibilityRules(field);
  const lines = [
    shown ? ["Shown when", groupSentence(shown, fields)] : null,
    field.requiredWhen
      ? ["Required when", groupSentence(field.requiredWhen, fields)]
      : null,
  ];
  return lines.flatMap((line) => (line?.[1] ? [`${line[0]} ${line[1]}`] : []));
}

/** The questions that are shown or required depending on this answer. */
export function dependentQuestions(
  id: string,
  fields: FormField[],
): FormField[] {
  return fields.filter((field) => ruleSources(field).includes(id));
}

/** How an answer is compared; a question cannot switch group while others use it. */
function answerFamily(type: FormField["type"]): string {
  if (isContentElement(type)) return "none";
  if (type === "checkbox" || type === "consent") return "tick";
  if (type === "multiselect") return "several";
  if (hasOptions(type)) return "one";
  if (type === "number" || type === "rating") return "number";
  return "text";
}

const usesChoice = (rule: Rule, source: FormField) =>
  typeof rule.value === "string" &&
  (source.type === "multiselect"
    ? rule.operator === "contains" || rule.operator === "not_contains"
    : rule.operator === "equals" || rule.operator === "not_equals");

function choicesInUse(source: FormField, fields: FormField[]): Set<string> {
  const used = new Set<string>();
  for (const field of fields) {
    if (
      field.condition?.fieldId === source.id &&
      typeof field.condition.equals === "string"
    )
      used.add(field.condition.equals);
    for (const group of [field.visibility, field.requiredWhen])
      for (const rule of group?.rules ?? [])
        if (rule.fieldId === source.id && usesChoice(rule, source))
          used.add(rule.value as string);
  }
  return used;
}

function renameIn(
  group: RuleGroup | undefined,
  source: FormField,
  from: string,
  to: string,
): RuleGroup | undefined {
  if (!group) return group;
  return {
    ...group,
    rules: group.rules.map((rule) =>
      rule.fieldId === source.id &&
      usesChoice(rule, source) &&
      rule.value === from
        ? { ...rule, value: to }
        : rule,
    ),
  };
}

/**
 * Applies an edited question to the form. Rewording a choice carries the
 * conditions that use it along; a change that would strand another question's
 * condition is refused with a reason instead.
 */
export function applyQuestionChange(
  fields: FormField[],
  index: number,
  next: FormField,
): { fields: FormField[] } | { problem: string } {
  const previous = fields[index];
  const dependents = dependentQuestions(previous.id, fields);
  const names = dependents.map((field) => quoted(field.label)).join(", ");
  let updated = fields.map((field, position) =>
    position === index ? next : field,
  );
  if (!dependents.length) return { fields: updated };
  if (answerFamily(previous.type) !== answerFamily(next.type))
    return {
      problem: `${names} ${dependents.length === 1 ? "depends" : "depend"} on this answer. Remove that condition before changing the answer type.`,
    };
  if (!hasOptions(next.type)) return { fields: updated };
  const changed = previous.options
    .map((_, position) => position)
    .filter(
      (position) => previous.options[position] !== next.options[position],
    );
  if (previous.options.length === next.options.length && changed.length === 1) {
    const from = previous.options[changed[0]];
    const to = next.options[changed[0]];
    // An emptied choice would leave its condition pointing at nothing, and the
    // next text typed would silently take the condition over.
    if (!to.trim() && choicesInUse(previous, fields).has(from))
      return {
        problem: `The choice ${quoted(from)} decides whether ${names} is shown or required. Type its new wording over it, or change that condition first.`,
      };
    updated = updated.map((field) => ({
      ...field,
      condition:
        field.condition?.fieldId === next.id && field.condition.equals === from
          ? { ...field.condition, equals: to }
          : field.condition,
      visibility: renameIn(field.visibility, next, from, to),
      requiredWhen: renameIn(field.requiredWhen, next, from, to),
    }));
    return { fields: updated };
  }
  const missing = [...choicesInUse(previous, fields)].filter(
    (option) => !next.options.includes(option),
  );
  return missing.length
    ? {
        problem: `The choice ${quoted(missing[0])} decides whether ${names} is shown or required. Change that condition before deleting the choice.`,
      }
    : { fields: updated };
}

/** A new question that appears for one particular answer to `source`. */
export function followUpQuestion(source: FormField, id: string): FormField {
  const last = source.options[source.options.length - 1] ?? "";
  const rule: Rule =
    source.type === "checkbox" || source.type === "consent"
      ? { fieldId: source.id, operator: "equals", value: true }
      : source.type === "multiselect"
        ? { fieldId: source.id, operator: "contains", value: last }
        : hasOptions(source.type)
          ? { fieldId: source.id, operator: "equals", value: last }
          : { fieldId: source.id, operator: "answered" };
  return {
    id,
    type: "text",
    label: "Tell us more",
    description: "",
    required: false,
    options: [],
    condition: null,
    visibility: { mode: "all", rules: [rule] },
  };
}
