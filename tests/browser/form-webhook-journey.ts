import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { WebhookSettings } from "../../src/features/forms/webhook_schemas";

const panel = (page: Page) =>
  page.locator("section.forms-settings").filter({
    has: page.getByRole("heading", {
      name: "Tell another app about new responses",
      exact: true,
    }),
  });

async function readSettings(page: Page, formId: string) {
  const response = await page.request.get(`/api/admin/forms/${formId}/webhook`);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const result = (await response.json()) as WebhookSettings;
  // Check names before values so a regression cannot print a returned secret.
  expect(Object.keys(result).sort()).toEqual([
    "configured",
    "deliveries",
    "deliveryEnabled",
    "enabled",
    "endpoint",
    "paused",
    "revision",
    "secretConfigured",
    "statusEvents",
  ]);
  expect(result.deliveryEnabled).toBe(false);
  return result;
}

/** Configure a synthetic destination while installation delivery is paused. */
export async function configureFormWebhook(page: Page, formId: string) {
  await readSettings(page, formId);
  const settings = panel(page);
  await settings
    .getByLabel("Address of the other app", { exact: true })
    .fill("https://hooks.example.org/responses");
  const secret = settings.getByLabel("Signing secret", { exact: true });
  await expect(secret).toHaveAttribute("type", "password");
  // Send a native input event without putting the secret in a Playwright fill
  // action label. Tracing/video are disabled; no secret enters test artifacts.
  await secret.evaluate((input, value) => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, randomBytes(32).toString("hex"));
  await settings
    .getByRole("checkbox", {
      name: "Send a notification for each new response",
      exact: true,
    })
    .check();
  await settings
    .getByRole("checkbox", {
      name: "Also when a response is marked In progress or Closed",
      exact: true,
    })
    .check();
  await settings
    .getByRole("button", { name: "Save notification settings", exact: true })
    .click();
  await expect(
    settings.getByText(/^Saved\. Notifications that were waiting/),
  ).toBeVisible();
  await expect(
    settings.getByLabel("Replace signing secret (optional)", { exact: true }),
  ).toHaveValue("");
  const saved = await readSettings(page, formId);
  expect(saved.secretConfigured).toBe(true);
  expect(saved.enabled).toBe(true);
  expect(saved.statusEvents).toBe(true);
  expect(saved.endpoint).toBe("https://hooks.example.org/responses");
  expect(saved.deliveries).toHaveLength(0);
}

/** B02's real submission is queued once; local job processing makes no HTTP call. */
export async function reviewFormWebhook(
  page: Page,
  formId: string,
  submissionId: string,
) {
  const saved = await readSettings(page, formId);
  expect(saved.deliveries).toHaveLength(1);
  expect(saved.deliveries[0].submissionId).toBe(submissionId);
  expect(saved.deliveries[0].status).toBe("pending");
  expect(saved.deliveries[0].attempts).toBe(0);
  await page.goto(`/admin/forms/${formId}`);
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  const settings = panel(page);
  await expect(
    settings.getByLabel("Replace signing secret (optional)", { exact: true }),
  ).toHaveValue("");
  await expect(
    settings.getByRole("link", { name: "View response", exact: true }),
  ).toHaveAttribute(
    "href",
    `/admin/forms/${formId}/submissions/${submissionId}`,
  );
  await expect(
    settings.getByText(
      /Sending to other apps is turned off on this installation/,
    ),
  ).toBeVisible();
  await settings.screenshot({ path: ".local/forms-webhook-settings.png" });
}

/** Marking the response In progress queues one status notice for the other app. */
export async function reviewStatusNotice(
  page: Page,
  formId: string,
  submissionId: string,
) {
  const saved = await readSettings(page, formId);
  expect(
    saved.deliveries
      .map((job) => [job.event, job.responseStatus, job.submissionId])
      .sort(),
  ).toEqual([
    ["received", null, submissionId],
    ["status_changed", "reviewing", submissionId],
  ]);
}

/** The club's webhook for every form has its own page and stays private. */
export async function reviewClubWebhook(page: Page, visitor: Page) {
  expect((await visitor.request.get("/api/admin/forms/webhook")).status()).toBe(
    401,
  );
  await page.goto("/admin/forms");
  await page
    .getByRole("link", { name: "Connect another app", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Tell another app about every form's responses",
      exact: true,
    }),
  ).toBeVisible();
  const response = await page.request.get("/api/admin/forms/webhook");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toMatchObject({
    configured: false,
    enabled: false,
    deliveries: [],
  });
}
