import { expect, type Page } from "@playwright/test";
import { smokeOrigin as origin } from "../../scripts/smoke_origin.mjs";

/**
 * B01 continuation on a published public event: the overview says what visitors
 * see, and saved details reach them only after Publish is confirmed.
 */
export async function eventOverviewJourney(
  owner: Page,
  visitor: Page,
  eventId: string,
  title: string,
) {
  const publicUrl = `${origin}/events/${eventId}/en/website`;
  const heading = (name: string) =>
    visitor.getByRole("heading", { name, level: 1, exact: true });
  await owner.setViewportSize({ width: 1440, height: 1000 });
  // Let the page editor finish its preview request before leaving it.
  await owner.waitForLoadState("networkidle");
  await owner.goto(`/admin/events/${eventId}`);
  await expect(
    owner.getByText("Listed on the website.", { exact: true }),
  ).toBeVisible();
  await expect(
    owner.getByRole("link", { name: "View event page", exact: true }),
  ).toHaveAttribute("href", /\/en\/website$/);
  const numbers = owner.getByRole("region", {
    name: "Event numbers",
    exact: true,
  });
  await expect(
    numbers.getByRole("button", { name: /^Event page/ }),
  ).toContainText("Published");
  await expect(
    numbers.getByRole("button", { name: /^Registration/ }),
  ).toBeVisible();
  const publish = owner.getByRole("button", {
    name: "Publish changes",
    exact: true,
  });
  await expect(publish).toHaveCount(0);

  await owner
    .getByRole("button", { name: "Edit details", exact: true })
    .click();
  await owner
    .getByLabel("Event name", { exact: true })
    .fill(`${title} renamed`);
  await owner
    .getByRole("button", { name: "Save event draft", exact: true })
    .click();
  await expect(
    owner.getByText("Saved. Publish the changes to update what visitors see.", {
      exact: true,
    }),
  ).toBeVisible();
  // Saving is private: visitors keep the published name until Publish is confirmed.
  await visitor.goto(publicUrl);
  await expect(heading(title)).toBeVisible();
  const question = owner.getByRole("dialog", {
    name: "Publish these changes?",
    exact: true,
  });
  await publish.click();
  await expect(
    question.getByText(`${title} renamed`, { exact: true }),
  ).toBeVisible();
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await visitor.reload();
  await expect(heading(title)).toBeVisible();
  await publish.click();
  await question.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(
    owner.getByText("Published. Visitors now see this event.", { exact: true }),
  ).toBeVisible();
  await expect(publish).toHaveCount(0);
  await visitor.reload();
  await expect(heading(`${title} renamed`)).toBeVisible();

  await owner.getByRole("button", { name: "Overview", exact: true }).click();
  for (const [device, width] of [
    ["desktop", 1440],
    ["phone", 390],
  ] as const) {
    await owner.setViewportSize({ width, height: 1000 });
    expect(
      await owner.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await owner.screenshot({ path: `.local/event-overview-${device}.png` });
  }
  await owner.setViewportSize({ width: 1440, height: 1000 });
}

/**
 * A new team-only event with a page is published from its overview in one
 * confirmed press, and stays closed to visitors after it.
 */
export async function eventFirstPublishJourney(
  owner: Page,
  visitor: Page,
  title: string,
  startsAt: string,
) {
  await owner.setViewportSize({ width: 1440, height: 1000 });
  await owner.goto("/admin/events");
  await owner.getByRole("button", { name: "New event", exact: true }).click();
  const dialog = owner.getByRole("dialog", { name: "New event", exact: true });
  await dialog.getByLabel("Event name", { exact: true }).fill(title);
  await dialog.getByRole("radio", { name: /^Simple event/ }).check();
  await dialog.getByLabel("Start time", { exact: true }).fill(startsAt);
  await dialog
    .getByRole("button", { name: "Create event", exact: true })
    .click();
  await expect(owner).toHaveURL(/\/admin\/events\/[0-9a-f-]{36}$/);
  const eventId = new URL(owner.url()).pathname.split("/").at(-1)!;
  const publicUrl = `${origin}/events/${eventId}/en/website`;
  await expect(
    owner.getByText("Only your team can see it until you publish.", {
      exact: true,
    }),
  ).toBeVisible();
  const publish = owner.getByRole("button", { name: "Publish", exact: true });
  const question = owner.getByRole("dialog", {
    name: "Publish this event?",
    exact: true,
  });
  await publish.click();
  await expect(question.getByText(title, { exact: true })).toBeVisible();
  await expect(
    question.getByText("Only your team can open it.", { exact: true }),
  ).toBeVisible();
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await published(owner, eventId)).toBe(false);
  await publish.click();
  await question.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(
    owner.getByText("Published for your team.", { exact: true }),
  ).toBeVisible();
  await expect(publish).toHaveCount(0);
  await expect(
    owner.getByRole("link", { name: "View event page", exact: true }),
  ).toHaveCount(0);
  const workspace = (await owner.request
    .get(`/api/admin/events/${eventId}/website`)
    .then((response) => response.json())) as {
    publishedVisibility: string | null;
    pages: { moduleKey: string | null; publishedRevisionId: string | null }[];
  };
  expect(workspace.publishedVisibility).toBe("private");
  expect(
    workspace.pages.some(
      (page) => page.moduleKey === "website" && page.publishedRevisionId,
    ),
  ).toBe(true);
  expect((await visitor.request.get(publicUrl)).status()).toBe(404);
}

/**
 * Publish on the overview cannot pass the form rule: a page that shows forms
 * which are not published yet is refused and nothing becomes visible.
 */
export async function eventPublishRefusalJourney(
  owner: Page,
  visitor: Page,
  eventId: string,
) {
  await owner.setViewportSize({ width: 1440, height: 1000 });
  await owner.goto(`/admin/events/${eventId}`);
  await owner.getByRole("button", { name: "Publish", exact: true }).click();
  await owner
    .getByRole("dialog", { name: "Publish this event?", exact: true })
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  await expect(
    owner.getByText(
      "Publish each referenced form before publishing this page.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(await published(owner, eventId)).toBe(false);
  await expect(
    owner.getByText("Only your team can see it until you publish.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    (
      await visitor.request.get(`${origin}/events/${eventId}/en/website`)
    ).status(),
  ).toBe(404);
}

async function published(owner: Page, eventId: string) {
  const event = (await owner.request
    .get(`/api/admin/events/${eventId}`)
    .then((response) => response.json())) as { published: boolean };
  return event.published;
}
