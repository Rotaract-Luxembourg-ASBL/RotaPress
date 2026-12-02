/** How an event's time reads in administration: a date tile, one line and "In 3 days". */

type Schedule = { startsAt: string; endsAt: string | null; timezone: string };

function formatter(timezone: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, ...options });
  } catch {
    return new Intl.DateTimeFormat("en-GB", options);
  }
}
function instant(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
/** The calendar day in the event's own time zone, as a day number since 1970. */
function dayNumber(date: Date, timezone: string) {
  const parts = formatter(timezone, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) =>
    Number(parts.find((item) => item.type === type)?.value);
  return Math.round(
    Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000,
  );
}

export function eventDateTile(event: Pick<Schedule, "startsAt" | "timezone">) {
  const start = instant(event.startsAt);
  if (!start) return null;
  return {
    month: formatter(event.timezone, { month: "short" }).format(start),
    day: formatter(event.timezone, { day: "numeric" }).format(start),
  };
}

/** "Sat 12 Dec, 18:00 – 22:00", with the year when it is not this one. */
export function eventWhenLine(event: Schedule, now = new Date()) {
  const start = instant(event.startsAt);
  if (!start) return "";
  const end = instant(event.endsAt);
  const year = (date: Date) =>
    formatter(event.timezone, { year: "numeric" }).format(date);
  const day = (date: Date) =>
    formatter(event.timezone, {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(year(date) === year(now) ? {} : { year: "numeric" }),
    })
      .format(date)
      .replace(",", "");
  const time = (date: Date) =>
    formatter(event.timezone, { hour: "2-digit", minute: "2-digit" }).format(
      date,
    );
  const sameDay =
    end && dayNumber(end, event.timezone) === dayNumber(start, event.timezone);
  const line = `${day(start)}, ${time(start)}${
    end ? ` – ${sameDay ? time(end) : `${day(end)}, ${time(end)}`}` : ""
  }`;
  // Name the zone only when this device's clock reads differently.
  const clock: Intl.DateTimeFormatOptions = {
    dateStyle: "short",
    timeStyle: "short",
  };
  if (
    new Intl.DateTimeFormat("en-GB", clock).format(start) ===
    formatter(event.timezone, clock).format(start)
  )
    return line;
  const zone = formatter(event.timezone, { timeZoneName: "short" })
    .formatToParts(start)
    .find((item) => item.type === "timeZoneName")?.value;
  return zone ? `${line} (${zone})` : line;
}

/** "Today", "Tomorrow", "In 3 days", "Happening now"; nothing once it is over. */
export function eventCountdown(event: Schedule, now = new Date()) {
  const start = instant(event.startsAt);
  if (!start) return null;
  if (start <= now) {
    const end =
      instant(event.endsAt) ?? new Date(start.getTime() + 3 * 3_600_000);
    return now <= end ? "Happening now" : null;
  }
  const days =
    dayNumber(start, event.timezone) - dayNumber(now, event.timezone);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 14) return `In ${days} days`;
  if (days < 60) return `In ${Math.round(days / 7)} weeks`;
  return `In ${Math.round(days / 30)} months`;
}

/** A saved instant as the value of a `datetime-local` field on this device. */
export function toLocalInput(value: string | null) {
  const date = instant(value);
  if (!date) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}
/** What was typed into a `datetime-local` field, as an instant. */
export function fromLocalInput(value: string) {
  return instant(value)?.toISOString() ?? "";
}
