export type PageCard = {
  id: string;
  title: string;
  description: string;
  href: string;
  assetId: string | null;
  /** The story date (YYYY-MM-DD) for a page with a Story date block. */
  date: string | null;
  /** Whether the page is a news story, listed by Latest news. */
  story: boolean;
};
