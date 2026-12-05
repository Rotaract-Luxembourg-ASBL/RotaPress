import { expect, type Locator, type Page } from "@playwright/test";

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

/** The public page keeps the chosen month and layout while My subscriptions is open. */
export async function expectTabsKeepPeriod(page: Page, calendar: Locator) {
  const period = calendarPeriod(calendar);
  const chosen = await period.innerText();
  const layout = calendar.locator('.calendar-view-switch [aria-pressed="true"]');
  const chosenLayout = await layout.innerText();
  const tabs = page.getByRole("navigation", { name: "Calendar workspace", exact: true });
  const subscriptions = tabs.getByRole("button", { name: "My subscriptions", exact: true });
  await subscriptions.click();
  await expect(subscriptions).toHaveAttribute("aria-current", "page");
  await expect(calendar).toBeHidden();
  await tabs.getByRole("button", { name: "Explore calendar", exact: true }).click();
  await expect(period).toHaveText(chosen);
  await expect(layout).toHaveText(chosenLayout);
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
