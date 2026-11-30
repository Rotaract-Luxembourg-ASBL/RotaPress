import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Types into an event editor while its background refresh still waits for the
 * server. Returning to the window starts that refresh and holding its request
 * keeps it open, so an editor that locks or replaces its form during a refresh
 * fails here every time instead of only when the timing happens to line up.
 *
 * The check uses a page of its own and leaves nothing saved. Its route stays in
 * place until that page closes: removing a route while a request it holds is
 * still open can leave the request hanging in Playwright.
 */
export async function typeDuringHeldRefresh(
  manager: Page,
  url: string,
  endpoint: string,
  field: (page: Page) => Locator,
  value: string,
) {
  const page = await manager.context().newPage();
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = 0;
  let open = 0;
  try {
    await page.goto(url);
    const input = field(page);
    await expect(input).toBeEditable();
    await page.route(`**${endpoint}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      held += 1;
      open += 1;
      try {
        await released;
        await route.fulfill({ response: await route.fetch() });
      } finally {
        open -= 1;
      }
    });
    await expect
      .poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        return held;
      })
      .toBeGreaterThan(0);
    await expect(
      input,
      "The editor stays editable while it refreshes",
    ).toBeEditable();
    await input.fill(value);
    await expect(input).toHaveValue(value);
    release();
    await expect.poll(() => open).toBe(0);
    await expect(input, "The refresh keeps unsaved input").toHaveValue(value);
  } finally {
    release();
    await expect
      .poll(() => open, { timeout: 5_000 })
      .toBe(0)
      .catch(() => undefined);
    await page.close();
  }
}
