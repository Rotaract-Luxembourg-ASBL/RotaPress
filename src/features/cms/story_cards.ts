import { flattenBlocks, type CmsData } from "./cms_schemas";
import { clubDay } from "./news";

/**
 * Whether a page is a news story and the date it shows: the Story date block's
 * own date, else the club-local day of its first publication (none yet for a
 * page that was never published).
 */
export function storyFacts(
  data: CmsData,
  firstPublishedAt: Date | null,
  timeZone?: string,
): { story: boolean; date: string | null } {
  const block = flattenBlocks(data.content).find(
    (item) => item.type === "StoryDate",
  );
  if (block?.type !== "StoryDate") return { story: false, date: null };
  return {
    story: true,
    date:
      block.props.date ||
      (firstPublishedAt ? clubDay(firstPublishedAt, timeZone) : null),
  };
}
