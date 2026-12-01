/**
 * A `datetime-local` value `days` from now at `hour`:00 (UTC, like the CI browser).
 * Event journeys list upcoming events, so a fixed date fails once it has passed:
 * B01 broke on 1 December 2026 when "2026-12-01T18:00" became the past.
 */
export function futureDateTime(days: number, hour = 18): string {
  const date = new Date(Date.now() + days * 86_400_000);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString().slice(0, 16);
}
