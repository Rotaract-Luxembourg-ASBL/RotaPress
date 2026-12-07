/*
 * Counts behind the administration Overview charts. Each part is null when the
 * person may not read its records or its feature is off; every count follows the
 * same scope as the workspace that owns the records.
 */

/** One activity over the last twelve weeks, the last two 30-day periods and this year. */
export type TrendSeries = {
  /** Oldest week first; the last week is the current one, so far. */
  weekly: number[];
  last30: number;
  previous30: number;
  /** Since 1 January (UTC). */
  year: number;
};

export type OverviewTrendsDto = {
  /** Monday (UTC) of each week in `weekly`, as an ISO date. */
  weeks: string[];
  /** First day (UTC) of each of the last twelve months, ending with this one. */
  months: string[];
  year: number;
  /** Contact and event form responses the person may read. */
  responses: TrendSeries | null;
  /** Confirmed sign-ups for events whose responses the person may manage. */
  signUps: TrendSeries | null;
  /** Membership applications, whatever their outcome. */
  applications: TrendSeries | null;
  members: {
    approved: number;
    /** Approved members by the month they applied, matching `months`. */
    monthly: number[];
    last30: number;
    previous30: number;
  } | null;
  events: {
    /** Published events starting each month of this year, January first. */
    monthly: number[];
    held: number;
    upcoming: number;
  } | null;
};

export type TrendWindow = { start: Date; end: Date };

const day = 86_400_000;

/** Every period the Overview counts, computed once from the request time. */
export function trendWindows(now: Date) {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * day;
  const weeks = Array.from({ length: 12 }, (_, index) => {
    const start = monday - (11 - index) * 7 * day;
    return { start: new Date(start), end: new Date(start + 7 * day) };
  });
  const month = (offset: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const months = Array.from({ length: 12 }, (_, index) => ({
    start: month(index - 11),
    end: month(index - 10),
  }));
  const year = now.getUTCFullYear();
  const calendar = Array.from({ length: 12 }, (_, index) => ({
    start: new Date(Date.UTC(year, index, 1)),
    end: new Date(Date.UTC(year, index + 1, 1)),
  }));
  const last30 = { start: new Date(now.getTime() - 30 * day), end: now };
  const previous30 = {
    start: new Date(now.getTime() - 60 * day),
    end: last30.start,
  };
  const thisYear = { start: calendar[0].start, end: now };
  const earliest = new Date(
    Math.min(
      weeks[0].start.getTime(),
      previous30.start.getTime(),
      thisYear.start.getTime(),
    ),
  );
  return {
    now,
    year,
    weeks,
    months,
    calendar,
    last30,
    previous30,
    thisYear,
    earliest,
  };
}

export type TrendWindows = ReturnType<typeof trendWindows>;

export const isoDate = (date: Date) => date.toISOString().slice(0, 10);
