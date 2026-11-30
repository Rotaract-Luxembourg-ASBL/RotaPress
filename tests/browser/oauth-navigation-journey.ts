import type { Page } from "@playwright/test";

const assistant = "https://oauth-client.example.test/connect";

/**
 * Opens the authorization URL as an AI app does, from a link on another site. The
 * synthetic assistant page is intercepted in-process; no external host is contacted.
 *
 * The route stays registered for the page's life. Removing a page's last route
 * switches request interception off, and in Playwright 1.63 a request that starts
 * during that switch is never continued: in CI the sign-in page's /api/me stayed
 * pending and the form kept loading (B01). The newest route for the URL answers.
 */
export async function openOAuthFromAssistant(page: Page, authorizeUrl: string) {
  await page.route(assistant, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<a href="${authorizeUrl.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">Connect to RotaPress</a>`,
    }),
  );
  await page.goto(assistant);
  await page.getByRole("link", { name: "Connect to RotaPress" }).click();
  // The assistant page has already loaded; wait for the link's navigation instead.
  const origin = new URL(assistant).origin;
  await page.waitForURL((url) => url.origin !== origin);
}
