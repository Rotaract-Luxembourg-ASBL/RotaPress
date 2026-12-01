import { expect, type Page } from "@playwright/test";
import type { CmsDetail } from "../../src/features/cms/cms_schemas";
import { editorPublishButton } from "./editor-publish";

/**
 * B02: a page's status, address and quick actions in the list, publishing from
 * the list with a short confirmation, and one-step Update from the editor.
 */
export async function pagePublishingJourney(
  page: Page,
  visitor: Page,
  origin: string,
) {
  const title = "Publishing flow page";
  const created = await page.request.post("/api/admin/cms/content", {
    headers: { origin },
    data: { kind: "page", locale: "en", title, slug: "publishing-flow-page" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const content = (await created.json()) as CmsDetail;
  const address = "/pages/en/publishing-flow-page";
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(
    `/admin/website?tab=pages&locale=en&collection=all&search=${encodeURIComponent(title)}`,
  );
  const workspace = page.getByRole("region", {
    name: "Website pages",
    exact: true,
  });
  const row = workspace.locator(".page-workspace-row");
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Draft", { exact: true })).toBeVisible();
  await expect(row.getByText("Last edited", { exact: true })).toBeVisible();
  // A draft has no public address to open yet: it offers a private preview.
  await expect(row.getByText(address, { exact: true })).toBeVisible();
  await expect(row.getByRole("link", { name: address })).toHaveCount(0);
  await expect(
    row.getByRole("link", { name: `Preview ${title}`, exact: true }),
  ).toBeVisible();
  expect((await visitor.request.get(address)).status()).toBe(404);

  // The menu offers only what fits a draft: Publish, never Unpublish.
  const actions = row.getByLabel(`Actions for ${title}`, { exact: true });
  await actions.click();
  const menu = row.getByRole("group", {
    name: `Actions for ${title} options`,
    exact: true,
  });
  await expect(
    menu.getByRole("button", { name: "Unpublish", exact: true }),
  ).toHaveCount(0);
  await menu.getByRole("button", { name: "Publish", exact: true }).click();
  const confirmation = page.getByRole("dialog", {
    name: "Publish?",
    exact: true,
  });
  await expect(confirmation.getByText(title, { exact: true })).toBeVisible();
  await expect(confirmation.getByText(address, { exact: true })).toBeVisible();
  await expect(
    confirmation.getByRole("link", { name: "Preview", exact: true }),
  ).toHaveAttribute("href", `/admin/website/${content.id}/preview?locale=en`);
  // The menu does not stay open behind the confirmation.
  await expect(menu).toBeHidden();
  await confirmation
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  await expect(
    workspace.getByText(
      "Published 1 page. Visitors now see the latest saved version.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(row.getByText("Published", { exact: true })).toBeVisible();
  await expect(
    row.getByRole("link", {
      name: `View ${title} on the website`,
      exact: true,
    }),
  ).toHaveAttribute("href", address);
  expect((await visitor.request.get(address)).status()).toBe(200);
  await actions.click();
  await expect(
    menu.getByRole("button", { name: "Publish", exact: true }),
  ).toHaveCount(0);
  await expect(
    menu.getByRole("button", { name: "Unpublish", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // Phone: the row's actions stay inside the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await row.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth;
    }),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Editor: with nothing to publish, Update says why it is unavailable.
  await row.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.locator(".editor-toolbar")).toBeVisible();
  const update = editorPublishButton(page);
  await expect(update).toHaveText("Update");
  await expect(update).toBeDisabled();
  await expect(update).toHaveAttribute(
    "title",
    "Visitors already see this version",
  );

  // An unsaved change makes Update available: one step saves and publishes.
  const changed = "Publishing flow page updated";
  await page.getByLabel("Page title", { exact: true }).fill(changed);
  await expect(update).toBeEnabled();
  await update.click();
  const review = page.getByRole("dialog", {
    name: "Update this page?",
    exact: true,
  });
  await expect(review.getByText(changed, { exact: true })).toBeVisible();
  await expect(
    review
      .getByRole("list", { name: "What changes", exact: true })
      .getByText("Title changed", { exact: true }),
  ).toBeVisible();
  // Cancel leaves both the draft and the public page alone.
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toBeHidden();
  await visitor.goto(address);
  await expect(visitor).toHaveTitle(new RegExp(`^${title} \\|`));
  await update.click();
  await review.getByRole("button", { name: "Update", exact: true }).click();
  await expect(
    page.getByText("Published. Visitors now see this version.", {
      exact: true,
    }),
  ).toBeVisible();
  await visitor.reload();
  await expect(visitor).toHaveTitle(new RegExp(`^${changed} \\|`));
  await expect(update).toBeDisabled();
  const saved = (await page.request
    .get(`/api/admin/cms/content/${content.id}?locale=en`)
    .then((response) => response.json())) as CmsDetail;
  expect(saved.draft.title).toBe(changed);
  expect(saved.publishedRevisionId).toBe(saved.draft.id);

  // A colleague saves a newer draft while this editor holds an older one.
  // Update publishes nothing, says why, and offers the latest draft.
  const saveDraft = async (expected: CmsDetail, next: string) => {
    const response = await page.request.post(
      `/api/admin/cms/content/${content.id}/save`,
      {
        headers: { origin },
        data: {
          locale: "en",
          expectedRevisionId: expected.draft.id,
          title: next,
          slug: expected.draft.slug,
          description: expected.draft.description,
          socialImageId: expected.draft.socialImageId,
          data: expected.draft.data,
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as CmsDetail;
  };
  const first = await saveDraft(saved, "Publishing flow first draft");
  await page.reload();
  await expect(update).toBeEnabled();
  const latest = "Publishing flow latest draft";
  await saveDraft(first, latest);
  await update.click();
  await review.getByRole("button", { name: "Update", exact: true }).click();
  await expect(
    page.getByText(/^Someone saved a newer draft of this page/),
  ).toBeVisible();
  await visitor.reload();
  await expect(visitor).toHaveTitle(new RegExp(`^${changed} \\|`));
  await page
    .getByRole("button", { name: "Compare changes", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Compare with the latest draft", exact: true })
    .getByRole("button", { name: "Use latest saved draft", exact: true })
    .click();
  await expect(page.getByLabel("Page title", { exact: true })).toHaveValue(
    latest,
  );
  await update.click();
  await review.getByRole("button", { name: "Update", exact: true }).click();
  await expect(
    page.getByText("Published. Visitors now see this version.", {
      exact: true,
    }),
  ).toBeVisible();
  await visitor.reload();
  await expect(visitor).toHaveTitle(new RegExp(`^${latest} \\|`));
}
