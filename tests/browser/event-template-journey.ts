import { randomUUID } from "node:crypto";
import { expect, type Page, type Browser } from "@playwright/test";
import { smokeOrigin as origin } from "../../scripts/smoke_origin.mjs";
import { futureDateTime } from "./future-date";
import { withSubmissionCheck } from "./submission-check";
import { eventLayoutJourney } from "./event-layout-journey";
import {
  eventFirstPublishJourney,
  eventOverviewJourney,
  eventPublishRefusalJourney,
} from "./event-overview-journey";

/** B01 continuation using its existing real OTP sessions and synthetic records. */
export async function eventTemplateJourney(
  owner: Page,
  manager: Page,
  browser: Browser,
  sourceId: string,
) {
  const anonymous = await browser.newContext();
  const visitor = await anonymous.newPage();
  const eventStart = futureDateTime(45);
  const startingPoints: Record<string, RegExp> = {
    simple: /^Simple event/,
    networking: /^Networking/,
    fundraiser: /^Fundraiser/,
    copy: /^Copy an event/,
  };
  async function create(
    title: string,
    selection: string,
    screenshots = false,
    expectedForms = 1,
  ) {
    await owner.goto("/admin/events");
    await owner.getByRole("button", { name: "New event", exact: true }).click();
    const dialog = owner.getByRole("dialog", {
      name: "New event",
      exact: true,
    });
    const submit = dialog.getByRole("button", {
      name: "Create event",
      exact: true,
    });
    const name = dialog.getByLabel("Event name", { exact: true });
    const start = dialog.getByLabel("Start time", { exact: true });
    const end = dialog.getByLabel("End time (optional)", { exact: true });
    const copy = selection.startsWith("copy:");
    const startingPoint = dialog.getByRole("radio", {
      name: startingPoints[copy ? "copy" : selection],
    });
    if (screenshots) {
      // One screen: every problem is named beside its field and nothing is created.
      await submit.click();
      await expect(
        dialog.getByText("Give the event a name.", { exact: true }),
      ).toBeVisible();
      await expect(
        dialog.getByText("Choose when it starts.", { exact: true }),
      ).toBeVisible();
      await expect(name).toBeFocused();
    }
    await name.fill(title);
    await startingPoint.check();
    await start.fill(eventStart);
    if (screenshots) {
      await end.fill(eventStart.replace("T18:00", "T17:00"));
      await submit.click();
      await expect(
        dialog.getByText("The end must be after the start.", { exact: true }),
      ).toBeVisible();
      await end.fill("");
      // A refused attempt keeps what was typed and chosen.
      await expect(name).toHaveValue(title);
      await expect(start).toHaveValue(eventStart);
      await expect(startingPoint).toBeChecked();
    }
    if (copy) {
      const copiedFrom = selection.slice(5);
      const read = () =>
        owner.request
          .get(`/api/admin/events/${copiedFrom}`)
          .then((response) => response.json());
      const source = await read();
      await dialog.getByLabel("Find an event to copy").fill(source.title);
      await dialog
        .getByRole("radio", { name: source.title, exact: true })
        .check();
      // A copy names the tools it switches on; they are not a choice here.
      const copiedTools = dialog.getByRole("group", {
        name: "Tools it switches on",
        exact: true,
      });
      for (const tool of ["Event page", "Registration"]) {
        const chip = copiedTools.getByRole("checkbox", {
          name: tool,
          exact: true,
        });
        await expect(chip).toBeChecked();
        await expect(chip).toBeDisabled();
      }
      // The source changes after its preview: the old review creates nothing.
      const saveVenue = async (venue: string) =>
        owner.request.patch(`/api/admin/events/${copiedFrom}`, {
          headers: { origin },
          data: {
            title: source.title,
            description: source.description,
            startsAt: source.startsAt,
            endsAt: source.endsAt,
            timezone: source.timezone,
            venue,
            visibility: source.visibility,
            expectedVersion: (await read()).version,
          },
        });
      const changed = dialog.getByText(
        "The event you are copying has changed. Check what is copied, then create it.",
        { exact: true },
      );
      const registrationChip = copiedTools.getByRole("checkbox", {
        name: "Registration",
        exact: true,
      });
      expect((await saveVenue(`${source.venue} (moved)`)).ok()).toBe(true);
      await submit.click();
      await expect(changed).toBeVisible();
      // The refreshed preview is on screen before the person creates it.
      await expect(registrationChip).toBeChecked();
      // Editing the new event's details afterwards does not hide a second change.
      await dialog.getByLabel("Venue", { exact: true }).fill("Synthetic hall");
      await expect(changed).toBeHidden();
      expect((await saveVenue(source.venue)).ok()).toBe(true);
      await submit.click();
      await expect(changed).toBeVisible();
      await expect(registrationChip).toBeChecked();
    } else if (selection === "networking") {
      // The starting point shows the tools it switches on before anything exists.
      for (const tool of ["Event page", "Registration"])
        await expect(
          dialog.getByRole("checkbox", { name: tool, exact: true }),
        ).toBeChecked();
      await expect(
        dialog.getByRole("checkbox", { name: "Prizes", exact: true }),
      ).not.toBeChecked();
    }
    const events = (await owner.request
      .get(`/api/admin/events?search=${encodeURIComponent(title)}`)
      .then((r) => r.json())) as { events: { title: string }[] };
    expect(events.events.some((e) => e.title === title)).toBe(false);
    if (screenshots) {
      for (const [device, width] of [
        ["desktop", 1440],
        ["phone", 390],
      ] as const) {
        await owner.setViewportSize({ width, height: 1000 });
        await dialog.evaluate((el) => el.scrollTo(0, 0));
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await dialog.screenshot({
          path: `.local/event-create-${device}.png`,
        });
      }
    }
    await submit.click();
    await expect(owner).toHaveURL(/\/admin\/events\/[0-9a-f-]{36}$/);
    const id = new URL(owner.url()).pathname.split("/").at(-1)!;
    expect(
      (await visitor.request.get(`${origin}/events/${id}/en/website`)).status(),
    ).toBe(404);
    const config = (await owner.request
      .get(`/api/admin/events/${id}/registration`)
      .then((r) => r.json())) as { open: boolean; confirmedCount: number };
    expect(config.open).toBe(false);
    expect(config.confirmedCount).toBe(0);
    const forms = (await owner.request
      .get(`/api/admin/events/${id}/forms`)
      .then((r) => r.json())) as {
      forms: { publishedVersionId: string | null }[];
    };
    expect(forms.forms).toHaveLength(expectedForms);
    expect(forms.forms.every((form) => form.publishedVersionId === null)).toBe(
      true,
    );
    return id;
  }
  await owner.setViewportSize({ width: 1440, height: 1000 });
  const presetId = await create(
    "Synthetic networking starting copy",
    "networking",
    true,
  );
  await eventLayoutJourney(owner, visitor, presetId);
  await eventOverviewJourney(
    owner,
    visitor,
    presetId,
    "Synthetic networking starting copy",
  );
  expect(
    (await manager.request.get(`/api/admin/events/${presetId}`)).status(),
  ).toBe(404);
  const copiedId = await create(
    "Synthetic copied community event",
    `copy:${sourceId}`,
    false,
    2,
  );
  // The copy's page shows forms that are still drafts, so Publish is refused.
  await eventPublishRefusalJourney(owner, visitor, copiedId);
  await eventFirstPublishJourney(
    owner,
    visitor,
    "Synthetic team-only gathering",
    eventStart,
  );
  expect(
    (
      await visitor.request.get(`${origin}/events/${sourceId}/en/website`)
    ).status(),
  ).toBe(200);

  // Book a real test place so cancellation reviews and changes an actual count.
  await owner.goto(`/events/${sourceId}/en/registration`);
  await owner
    .getByRole("textbox", { name: "Your name", exact: false })
    .fill("Synthetic cancellation registrant");
  await owner.getByRole("button", { name: "Register", exact: true }).click();
  await expect(
    owner.getByText("Your place is confirmed.", { exact: true }),
  ).toBeVisible();
  await manager.goto(`/admin/events/${sourceId}?tab=details`);
  await manager.getByLabel("Event actions", { exact: true }).click();
  await manager
    .getByRole("button", { name: "Cancel event", exact: true })
    .click();
  const cancellation = manager.getByRole("dialog", {
    name: "Cancel this event?",
    exact: true,
  });
  await expect(
    cancellation.getByText("1 confirmed registration is cancelled too", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    cancellation.getByRole("button", { name: "Cancel event", exact: true }),
  ).toBeDisabled();
  for (const [device, width] of [
    ["desktop", 1440],
    ["phone", 390],
  ] as const) {
    await manager.setViewportSize({ width, height: 844 });
    expect(
      await cancellation.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await cancellation.screenshot({
      path: `.local/event-cancellation-${device}.png`,
    });
  }
  await cancellation
    .getByRole("checkbox", {
      name: "I understand this cannot be undone.",
      exact: true,
    })
    .check();
  await cancellation
    .getByRole("button", { name: "Cancel event", exact: true })
    .click();
  await expect(cancellation).toHaveCount(0);
  await expect(
    manager.getByLabel("Event name", { exact: true }),
  ).toBeDisabled();
  await owner.goto("/registrations");
  await expect(
    owner.getByRole("button", { name: "Cancel registration", exact: true }),
  ).toHaveCount(0);
  await visitor.goto(`${origin}/events/${sourceId}/en/registration`);
  await expect(
    visitor.getByText(
      "This event is cancelled. Registration and event forms on this website are closed.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    visitor.getByRole("button", { name: "Register", exact: true }),
  ).toHaveCount(0);
  await expect(
    visitor
      .getByRole("navigation", { name: "Event navigation" })
      .getByRole("link", { name: "Registration", exact: true }),
  ).toHaveCount(0);
  for (const [device, width] of [
    ["desktop", 1440],
    ["phone", 390],
  ] as const) {
    await visitor.setViewportSize({ width, height: 844 });
    expect(
      await visitor.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await visitor.screenshot({
      path: `.local/event-cancelled-public-${device}.png`,
      fullPage: true,
    });
  }
  expect(
    (
      await owner.request.post(`/api/events/${sourceId}/registration`, {
        headers: { origin },
        data: await withSubmissionCheck(
          owner.request,
          { event: sourceId },
          {
            versionId: randomUUID(),
            requestId: randomUUID(),
            answers: { name: "Synthetic closed registration" },
          },
        ),
      })
    ).status(),
  ).toBe(404);
  await anonymous.close();
}
