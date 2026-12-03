import { z } from "zod";
import { block } from "./block_fields";
import type { PageCard } from "./page_collection";

/**
 * A page with a Story date block is a news story. A blank date means "the day
 * the page was first published", so a new story needs no extra step.
 */
export const storyDateBlockSchema = block("StoryDate", {
  date: z.union([z.literal(""), z.iso.date()]),
});

const languageTags = { en: "en-GB", fr: "fr-LU", lb: "lb-LU" } as const;

/** "2024-03-12" → "12 March 2024" in the page's language. */
export function formatStoryDate(date: string, locale: string): string {
  const tag = languageTags[locale as keyof typeof languageTags] ?? "en-GB";
  try {
    return new Intl.DateTimeFormat(tag, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${date}T00:00:00Z`));
  } catch {
    return date;
  }
}

/** The calendar day of an instant in the club's time zone, as YYYY-MM-DD. */
export function clubDay(instant: Date, timeZone = "UTC"): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(instant);
  } catch {
    return instant.toISOString().slice(0, 10);
  }
}

/** Published stories, newest first; one page of them and the page count. */
export function latestStories(
  cards: PageCard[],
  page: number,
  perPage: number,
) {
  const stories = cards
    .filter((card) => card.story)
    .sort(
      (a, b) =>
        (b.date ?? "").localeCompare(a.date ?? "") ||
        a.title.localeCompare(b.title),
    );
  const pages = Math.max(1, Math.ceil(stories.length / perPage));
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
  return {
    items: stories.slice((current - 1) * perPage, current * perPage),
    page: current,
    pages,
    total: stories.length,
  };
}

/** `?page=` from the address; anything unusual is the first page. */
export function listPageNumber(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && /^[1-9]\d{0,3}$/u.test(raw)
    ? Number(raw)
    : 1;
}

/**
 * A preview's address query without `page`, so Latest news pager links keep
 * the language, page and snapshot being previewed.
 */
export function listQuery(
  params: Record<string, string | string[] | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (key !== "page" && typeof value === "string") query.set(key, value);
  return query.toString();
}
