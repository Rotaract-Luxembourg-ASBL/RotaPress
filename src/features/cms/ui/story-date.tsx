import { formatStoryDate } from "../news";

/** The story's date under its heading; blank falls back to the first publication. */
export function StoryDateBlock({
  date,
  publishedOn,
  locale = "en",
  editing = false,
}: {
  date: string;
  publishedOn?: string | null;
  locale?: string;
  editing?: boolean;
}) {
  const value = date || publishedOn;
  if (!value)
    return editing ? (
      <p className="cms-block cms-story-date cms-story-date-pending">
        Date of first publication
      </p>
    ) : null;
  return (
    <p className="cms-block cms-story-date">
      <time dateTime={value}>{formatStoryDate(value, locale)}</time>
    </p>
  );
}
