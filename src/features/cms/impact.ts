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

/**
 * Rows to show, in the order the club set them. Visitors see a row once it has
 * a figure or a short line; a year on its own is a slot still to fill, shown
 * only while editing or previewing.
 */
export function impactRows(items: ImpactRow[], editing = false): ImpactRow[] {
  return items.filter(
    (item) =>
      item.figure.trim() || item.text.trim() || (editing && item.year.trim()),
  );
}
