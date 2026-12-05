import { expect, type Locator } from "@playwright/test";

/*
 * Calendar period steps that hold on any date. The calendar starts at today in
 * its own time zone, which is not always today's UTC month, so journeys read the
 * period the calendar shows instead of comparing against `new Date()`.
 */

const monthLabel = (date: string) =>
  new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
const months = Array.from({ length: 12 }, (_, month) =>
  new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(
    Date.UTC(2026, month, 15),
  ),
);
function monthNumber(label: string) {
  const [name, year] = label.trim().split(" ");
  const month = months.indexOf(name);
  if (month < 0 || !/^\d{4}$/.test(year)) throw new Error(`Unexpected period "${label}".`);
  return Number(year) * 12 + month;
}

/** The heading naming the month a calendar shows. */
export const calendarPeriod = (calendar: Locator) =>
  calendar.locator(".calendar-period h2");

/** Moves to the next month, then checks every layout keeps that chosen month. */
export async function expectLayoutsKeepPeriod(calendar: Locator) {
  const period = calendarPeriod(calendar);
  const start = await period.innerText();
  await calendar
    .getByRole("button", { name: "Next period", exact: true })
    .click();
  await expect(period).not.toHaveText(start);
  const chosen = await period.innerText();
  for (const layout of ["Agenda", "Week", "Month", "Agenda"]) {
    const button = calendar.getByRole("button", { name: layout, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(period).toHaveText(chosen);
  }
}

/** Steps the calendar's period to the month of an ISO date. */
export async function showMonthOf(calendar: Locator, date: string) {
  const period = calendarPeriod(calendar);
  const target = monthLabel(date);
  for (let step = 0; step < 24; step++) {
    const shown = await period.innerText();
    if (shown === target) return;
    await calendar
      .getByRole("button", {
        name:
          monthNumber(shown) < monthNumber(target)
            ? "Next period"
            : "Previous period",
        exact: true,
      })
      .click();
    await expect(period).not.toHaveText(shown);
  }
  await expect(period).toHaveText(target);
}
