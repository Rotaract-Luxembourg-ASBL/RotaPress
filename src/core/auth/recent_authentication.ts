/** How long a sign-in may make sensitive changes, chosen club-wide by the owner
 * in Settings → Sign-in options. 0 means never ask again during a sign-in; a
 * sign-in from a different browser or trusted-proxy network still asks. */
export const recentSignInHourChoices = [12, 24, 168, 0] as const;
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
  const hours = recentSignInHours(value);
  return hours === 0 ? Number.POSITIVE_INFINITY : hours * 60 * 60 * 1000;
}

/** Plain words for messages: "for another day". */
export function recentSignInPeriod(value: unknown): string {
  switch (recentSignInHours(value)) {
    case 24:
      return "day";
    case 168:
      return "week";
    case 0:
      return "while you stay signed in";
    default:
      return "12 hours";
  }
}

export const recentSignInLabels: Record<RecentSignInHours, string> = {
  12: "Every 12 hours",
  24: "Once a day",
  168: "Once a week",
  0: "Never",
};
