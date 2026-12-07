import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { FormDto } from "../../src/features/forms/form_types";
import type { PartnerDto } from "../../src/features/partners/partner_schemas";
import { withSubmissionCheck } from "./submission-check";

/** A visitor's enquiry on a fresh contact form, so a new response is waiting. */
async function freshResponse(page: Page, visitor: Page, origin: string) {
  const created = await page.request.post("/api/admin/forms", {
    headers: { origin },
    data: { kind: "contact", title: "Synthetic Overview enquiries" },
  });
  expect(created.status()).toBe(201);
  const form = (await created.json()) as FormDto;
  const published = await page.request.post(
    `/api/admin/forms/${form.id}/publish`,
    { headers: { origin }, data: { expectedRevision: form.draftRevision } },
  );
  expect(published.status()).toBe(200);
  const submitted = await visitor.request.post(`/api/forms/${form.id}/submit`, {
    headers: { origin },
    data: await withSubmissionCheck(
      visitor.request,
      { form: form.id },
      {
        versionId: ((await published.json()) as FormDto).publishedVersionId,
        requestId: randomUUID(),
        answers: {
          name: "Synthetic Overview visitor",
          email: "overview-visitor@example.test",
          message: "Synthetic enquiry for the Overview",
        },
      },
    ),
  });
  expect(submitted.status()).toBe(201);
}

/** Extends B02: real collection counts, recoverable filters and mobile actions. */
export async function adminCollectionsJourney(
  page: Page,
  visitor: Page,
  origin: string,
) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/forms");
  const { forms } = (await page.request
    .get("/api/admin/forms")
    .then((r) => r.json())) as { forms: FormDto[] };
  const published = forms.filter(
    (form) => !form.archived && form.publishedVersionId,
  );
  const stats = page.getByRole("region", { name: "Form counts", exact: true });
  await expect(
    stats.getByRole("button", { name: /^Published/ }).locator("strong"),
  ).toHaveText(String(published.length));
  await stats.getByRole("button", { name: /^Published/ }).click();
  const library = page.getByRole("region", { name: "Your forms", exact: true });
  await expect(library.getByRole("listitem")).toHaveCount(published.length);
  const search = library.getByRole("searchbox", {
    name: "Search forms",
    exact: true,
  });
  await search.fill("no matching form qzxw");
  await expect(
    library.getByRole("heading", { name: "No forms to show" }),
  ).toBeVisible();
  await library
    .getByRole("button", { name: "Clear filters", exact: true })
    .first()
    .click();
  await expect(library.getByRole("listitem")).toHaveCount(
    forms.filter((form) => !form.archived).length,
  );

  const editable = forms.find((form) => !form.archived)!;
  const row = library.getByRole("listitem").filter({
    has: page.getByRole("link", { name: editable.draft.title, exact: true }),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const actions = row.getByLabel(`Actions for ${editable.draft.title}`, {
    exact: true,
  });
  await actions.focus();
  await actions.press("Enter");
  const menu = row.getByRole("group", {
    name: `Actions for ${editable.draft.title} options`,
    exact: true,
  });
  await expect(
    menu.getByRole("button", { name: "Archive form", exact: true }),
  ).toBeVisible();
  expect(
    await menu.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth;
    }),
  ).toBe(true);
  await actions.press("Escape");
  await expect(menu).toBeHidden();
  await expect(actions).toBeFocused();
  const collectionUrl = new URL(page.url());
  const returnTo = `${collectionUrl.pathname}${collectionUrl.search}`;
  await row.getByRole("link", { name: "Edit form", exact: true }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `/admin/forms/${editable.id}` &&
      url.searchParams.get("returnTo") === returnTo,
  );
  await page.getByRole("link", { name: "All forms", exact: true }).click();
  await expect(page).toHaveURL(collectionUrl.href);
  await expect(
    page.getByRole("heading", { name: "Forms", exact: true }),
  ).toBeVisible();

  await page.goto("/admin/partners");
  const { items } = (await page.request
    .get("/api/admin/partners")
    .then((r) => r.json())) as { items: PartnerDto[] };
  await page
    .getByRole("group", { name: "Directory categories" })
    .getByRole("button", { name: /^Sponsors/ })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Directory profiles" })
      .getByRole("listitem"),
  ).toHaveCount(
    items.filter((item) => item.draft.category === "sponsor").length,
  );
  await page
    .getByRole("searchbox", { name: "Search profiles" })
    .fill("no matching profile qzxw");
  await expect(
    page.getByRole("heading", { name: "No matching profiles" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .first()
    .click();
  await expect(
    page
      .getByRole("region", { name: "Directory profiles" })
      .getByRole("listitem"),
  ).toHaveCount(items.length);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await freshResponse(page, visitor, origin);
  await page.goto("/admin");
  // The Overview leads with work waiting for the owner, then events and activity.
  const inbox = (await page.request
    .get("/api/admin/inbox")
    .then((r) => r.json())) as { counts: { new: number } };
  const todo = page.getByRole("region", { name: "To do", exact: true });
  await expect(todo).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Coming up", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Recent activity", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Site status", exact: true }),
  ).toContainText("Website");
  // Headline numbers come from the authorized trends read, with a sparkline each.
  const numbers = page.getByRole("list", {
    name: "Club in numbers",
    exact: true,
  });
  await expect(numbers.getByRole("link", { name: /^Members/ })).toBeVisible();
  await expect(numbers.getByRole("img").first()).toBeVisible();
  // No counting explainers or a second copy of the menu.
  await expect(page.getByText("About these counts")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Quick links" })).toHaveCount(
    0,
  );
  expect(inbox.counts.new).toBeGreaterThan(0);
  const newResponses = todo.getByRole("link", { name: /new response/ });
  await expect(newResponses).toContainText(`${inbox.counts.new} new response`);
  await expect(todo.getByText("Loading…")).toHaveCount(0);
  for (const [device, width] of [
    ["desktop", 1440],
    ["phone", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `.local/admin-dashboard-${device}.png`,
      fullPage: true,
      mask: [page.locator(".admin-account")],
    });
  }
  await newResponses.click();
  await expect(
    page
      .getByRole("group", { name: "Filter responses by status" })
      .getByRole("button", { name: "New", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.goto("/admin/members?status=pending");
  await expect(
    page
      .getByRole("group", { name: "Membership views" })
      .getByRole("button", { name: /^Pending applications/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 1440, height: 1000 });
}
