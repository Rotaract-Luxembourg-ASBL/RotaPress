import { z } from "zod";
import { isSafeLink } from "../../core/safe-link";

/** "recurring" is shown as "Every year": a project the club runs again each year. */
export const projectStatuses = [
  "planned",
  "ongoing",
  "recurring",
  "completed",
] as const;
export const projectStatusSchema = z.enum(projectStatuses);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;
export const MAX_PROJECT_PHOTOS = 30;
export const projectPhotoSchema = z.strictObject({
  assetId: z.uuid(),
  alt: z.string().trim().max(250).default(""),
  caption: z.string().trim().max(250).optional(),
  focalX: z.number().int().min(0).max(100).optional(),
  focalY: z.number().int().min(0).max(100).optional(),
});
export type ProjectPhoto = z.infer<typeof projectPhotoSchema>;

/** Public editorial content only; volunteering does not imply participant records. */
export const projectContentSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(160),
    summary: z.string().trim().max(320).default(""),
    story: z.string().trim().max(12000).default(""),
    status: projectStatusSchema.default("planned"),
    location: z.string().trim().max(160).default(""),
    startDate: z.iso.date().nullable().default(null),
    endDate: z.iso.date().nullable().default(null),
    coverImageId: z.uuid().nullable().default(null),
    outcomes: z.string().trim().max(4000).default(""),
    linkLabel: z.string().trim().max(80).default(""),
    linkUrl: z
      .string()
      .trim()
      .max(2000)
      .refine(isSafeLink, "Use a local path or an http(s) link.")
      .default(""),
    photos: z.array(projectPhotoSchema).max(MAX_PROJECT_PHOTOS).default([]),
    photoLayout: z.enum(["grid", "slider"]).default("grid"),
    /** A club website page that replaces the built-in detail once both are published. */
    detailPageId: z.uuid().nullable().default(null),
  })
  .refine(
    (value) =>
      !value.startDate || !value.endDate || value.endDate >= value.startDate,
    {
      path: ["endDate"],
      message: "The end date must be on or after the start date.",
    },
  )
  .refine((value) => Boolean(value.linkUrl) === Boolean(value.linkLabel), {
    path: ["linkLabel"],
    message: "Add both a button label and a link, or leave both empty.",
  });

export type ProjectContent = z.infer<typeof projectContentSchema>;
export type PublicProject = Omit<ProjectContent, "detailPageId"> & {
  id: string;
  slug: string;
  coverAlt?: string;
  /** Where cards lead: the published detail page, otherwise `/projects/{slug}`. */
  href?: string;
};
export type ProjectDto = {
  id: string;
  slug: string;
  version: number;
  draft: ProjectContent;
  published: ProjectContent | null;
  changed: boolean;
  archived: boolean;
};

export const projectVersionSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
});
export const projectSaveSchema = projectVersionSchema.extend({
  content: projectContentSchema,
});
export const projectActionSchema = projectVersionSchema.extend({
  confirmed: z.literal(true),
});
