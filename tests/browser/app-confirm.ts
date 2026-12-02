import { expect, type Locator, type Page } from "@playwright/test";

const open = "[data-confirm-host] dialog[open]";
const accepting = new WeakMap<Page, { locator: Locator; asked: string[] }>();

/** The application's own confirmation dialog; it replaced the browser's confirm box. */
export function appConfirm(page: Page): Locator {
  return page.locator(open).last();
}

async function question(dialog: Locator) {
  return (await dialog.getByRole("heading").first().innerText()).trim();
}

/**
 * Answers the confirmation that the last action opened: "accept" chooses its
 * main action, "dismiss" its Cancel / Keep button. Returns the question asked.
 */
export async function answerConfirm(
  page: Page,
  answer: "accept" | "dismiss" = "accept",
): Promise<string> {
  if (accepting.has(page))
    throw new Error("Call stopAcceptingConfirms(page) before answering one.");
  const dialog = appConfirm(page);
  await expect(dialog).toBeVisible();
  const asked = await question(dialog);
  const buttons = dialog.locator(".dialog-actions > .button");
  // Preview, when present, is a link before Cancel; Cancel is the last outline button.
  await (
    answer === "accept"
      ? buttons.last()
      : dialog.locator(".dialog-actions > button.button-outline").last()
  ).click();
  await expect(dialog).toHaveCount(0);
  return asked;
}

/**
 * For the long journey that used to accept every browser confirm box: accept
 * each application confirmation as soon as it is in the way of the next step.
 */
export async function acceptConfirms(page: Page) {
  if (accepting.has(page)) return;
  const locator = page.locator(open);
  const asked: string[] = [];
  accepting.set(page, { locator, asked });
  await page.addLocatorHandler(locator, async (dialog) => {
    asked.push(await question(dialog.last()));
    await dialog.last().locator(".dialog-actions > .button").last().click();
  });
}

/** Stops accepting on its own, so a step can read or dismiss a confirmation. */
export async function stopAcceptingConfirms(page: Page) {
  const entry = accepting.get(page);
  if (!entry) return;
  await page.removeLocatorHandler(entry.locator);
  accepting.delete(page);
}

/**
 * Lets the accepting page answer a confirmation now, when the next step is a
 * request or a poll that would not look at the page by itself.
 */
export async function settleConfirms(page: Page) {
  await expect(page.locator(open)).toHaveCount(0);
}

/** Every question accepted on its own so far, oldest first. */
export function confirmsAccepted(page: Page): string[] {
  return accepting.get(page)?.asked ?? [];
}
