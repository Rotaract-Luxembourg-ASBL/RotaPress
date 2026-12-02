import { z } from "zod";
import { block, shortText, text } from "./block_fields";

/** One year of results: when, one headline figure and who it helped. */
export const impactRowSchema = z.strictObject({
  year: z.string().max(40),
  figure: z.string().max(80),
  text: shortText,
});
export type ImpactRow = z.infer<typeof impactRowSchema>;

/**
 * Results year by year, for a yearly fundraiser or a long-running project.
 * Plain text only: React escapes every field, so nothing here reaches HTML.
 */
export const impactBlockSchema = block("ImpactByYear", {
  title: shortText,
  introduction: text,
  layout: z.enum(["timeline", "table"]),
  yearLabel: z.string().max(60),
  figureLabel: z.string().max(60),
  textLabel: z.string().max(60),
  items: z.array(impactRowSchema).max(40),
});

/** Rows with something to say, in the order the club set them. */
export function impactRows(items: ImpactRow[]): ImpactRow[] {
  return items.filter(
    (item) => item.year.trim() || item.figure.trim() || item.text.trim(),
  );
}
