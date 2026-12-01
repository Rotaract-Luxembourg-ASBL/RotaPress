import { expect, type Page } from "@playwright/test";

/** The page editor's Publish (first time) or Update (already public) button. */
export function editorPublishButton(page: Page) {
  return page
    .locator(".editor-toolbar")
    .getByRole("button", { name: /^(Publish|Update)$/ });
}

/**
 * Publish or Update from the page editor: open the short review, confirm,
 * and wait until the editor reports that visitors see this version.
 */
export async function publishFromEditor(page: Page) {
  await editorPublishButton(page).click();
  await page
    .getByRole("dialog", { name: /^(Publish|Update) this / })
    .getByRole("button", { name: /^(Publish|Update)$/ })
    .click();
  await expect(
    page.getByText("Published. Visitors now see this version.", {
      exact: true,
    }),
  ).toBeVisible();
}
