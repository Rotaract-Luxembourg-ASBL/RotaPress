/** How long a sign-in may make sensitive changes. The owner picks one in
 * Settings → Sign-in options; seven days equals the session length, so the
 * longest choice means "only when signing in". There is deliberately no "never". */
export const recentSignInHourChoices = [1, 12, 24, 168] as const;
export type RecentSignInHours = (typeof recentSignInHourChoices)[number];

/** New and existing clubs keep one working day's window. */
export const defaultRecentSignInHours: RecentSignInHours = 12;
export const sensitiveSessionHours = defaultRecentSignInHours;
export const sensitiveSessionWindowMs = sensitiveSessionHours * 60 * 60 * 1000;

export function isRecentSignInHours(
  value: unknown,
): value is RecentSignInHours {
  return recentSignInHourChoices.some((choice) => choice === value);
}

/** Stored values were checked when written; anything else falls back to the default. */
export function recentSignInHours(value: unknown): RecentSignInHours {
  return isRecentSignInHours(value) ? value : defaultRecentSignInHours;
}

export function recentSignInWindowMs(value: unknown): number {
  return recentSignInHours(value) * 60 * 60 * 1000;
}

/** Plain words for messages: "for another day". */
export function recentSignInPeriod(value: unknown): string {
  switch (recentSignInHours(value)) {
    case 1:
      return "hour";
    case 24:
      return "day";
    case 168:
      return "7 days";
    default:
      return "12 hours";
  }
}

export const recentSignInLabels: Record<RecentSignInHours, string> = {
  1: "Every hour",
  12: "Every 12 hours",
  24: "Once a day",
  168: "Once a week",
};
