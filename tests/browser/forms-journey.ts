import { publishFromEditor } from "./editor-publish";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Browser, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { upsert } from "@engine";
import { rateLimit } from "@schema/auth";
import { openTestDatabases } from "../support/database";
import type {
  FormDto,
  SubmissionDto,
  SubmissionReceipt,
  SubmissionList,
} from "../../src/features/forms/form_types";
import { formSubmitSchema } from "../../src/features/forms/form_schemas";
import { runLocalTestJobs } from "./local-jobs";
import { withoutCheck, withSubmissionCheck } from "./submission-check";
import { formDeletionJourney } from "./form-deletion-journey";
import { inboxJourney } from "./inbox-journey";
import { formTemplateJourney } from "./form-template-journey";
import {
  configureFormWebhook,
  reviewClubWebhook,
  reviewFormWebhook,
  reviewStatusNotice,
} from "./form-webhook-journey";

type MailSummary = { ID: string; To: Array<{ Address: string }> };
const mailboxUrl = "http://127.0.0.1:18025";

async function mailText(recipient: string) {
  let text = "";
  await expect
    .poll(
      async () => {
        const mailbox = (await fetch(`${mailboxUrl}/api/v1/messages`).then(
          (response) => response.json(),
        )) as { messages: MailSummary[] };
        const message = mailbox.messages.find((item) =>
          item.To.some((target) => target.Address === recipient),
        );
        if (!message) return false;
        const detail = (await fetch(
          `${mailboxUrl}/api/v1/message/${message.ID}`,
        ).then((response) => response.json())) as { Text: string };
        text = detail.Text;
        return Boolean(text);
      },
      { message: "The synthetic recipient receives a real local SMTP message" },
    )
    .toBe(true);
  return text;
}

async function runTestNotifications(origin: string) {
  const result = (await runLocalTestJobs(origin)).find(
    (r) => r.event === "form_notifications_processed",
  );
  // One alert to the team and one thank-you to the visitor.
  expect(result?.sent).toBe(2);
}

async function submissionAbuseBoundary(
  publicPage: Page,
  formId: string,
  origin: string,
  input: ReturnType<typeof formSubmitSchema.parse>,
) {
  const endpoint = `/api/forms/${formId}/submit`;
  // A response without the spam check, or with the hidden field filled, gets
  // one plain answer that does not say which check failed.
  const unchecked = await publicPage.request.post(endpoint, {
    headers: { origin },
    data: { ...input, requestId: randomUUID() },
  });
  expect(unchecked.status()).toBe(400);
  expect(await unchecked.json()).toEqual({ error: "Please try again." });
  const target = { form: formId };
  const [invalidInput, filledInput] = await Promise.all([
    withSubmissionCheck(publicPage.request, target, {
      ...input,
      requestId: randomUUID(),
      answers: { ...input.answers, email: "not-an-email" },
    }),
    withSubmissionCheck(publicPage.request, target, {
      ...input,
      requestId: randomUUID(),
    }),
  ]);
  const filled = await publicPage.request.post(endpoint, {
    headers: { origin },
    data: {
      ...filledInput,
      check: { ...filledInput.check, extra: "https://spam.example" },
    },
  });
  expect(filled.status()).toBe(400);
  expect(await filled.json()).toEqual({ error: "Please try again." });
  const invalidAnswer = await publicPage.request.post(endpoint, {
    headers: { origin },
    data: invalidInput,
  });
  expect(invalidAnswer.status()).toBe(422);
  // Legal field lengths can exceed the old 32 KiB transport boundary in UTF-8.
  const multilingual = {
    ...input,
    requestId: randomUUID(),
    answers: {
      ...input.answers,
      name: "界".repeat(1000),
      message: "界".repeat(10000),
    },
  };
  expect(Buffer.byteLength(JSON.stringify(multilingual))).toBeGreaterThan(
    32 * 1024,
  );
  const accepted = await publicPage.request.post(endpoint, {
    headers: { origin },
    data: await withSubmissionCheck(publicPage.request, target, multilingual),
  });
  expect(accepted.status()).toBe(201);
  expect(await accepted.json()).toMatchObject({ duplicate: false });
  const oversized = await publicPage.request.post(endpoint, {
    headers: { origin },
    data: {
      ...input,
      answers: { ...input.answers, message: "x".repeat(65 * 1024) },
    },
  });
  expect(oversized.status()).toBe(413);
  const foreign = await publicPage.request.post(endpoint, {
    headers: { origin: "https://untrusted.example" },
    data: input,
  });
  expect(foreign.status()).toBe(403);

  // The restricted runtime account of the disposable local rotapress_test database.
  const databases = await openTestDatabases();
  const database = databases.db;
  const key = `app:form-submit-global:${createHash("sha256").update("local").digest("hex")}`;
  try {
    const lastRequest = Date.now();
    await upsert(
      database,
      rateLimit,
      { id: key, key, count: 120, lastRequest },
      { target: rateLimit.key, set: { count: 120, lastRequest } },
    );
    const limited = await publicPage.request.post(endpoint, {
      headers: {
        origin,
        "x-forwarded-for": "198.51.100.77",
        "x-real-ip": "203.0.113.24",
        forwarded: "for=192.0.2.33",
      },
      data: input,
    });
    expect(limited.status()).toBe(429);
  } finally {
    // Remove only the one known application bucket changed by this check.
    try {
      await database.delete(rateLimit).where(eq(rateLimit.key, key));
    } finally {
      await databases.close();
    }
  }
}

async function createForm(
  page: Page,
  kind: "contact" | "membership",
  title: string,
) {
  await page.goto("/admin/forms");
  await expect(page).toHaveURL(/\/admin\/forms$/);
  await page.getByRole("button", { name: "New form", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Create a form", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Form templates" })
    .getByRole("button", {
      name: kind === "contact" ? /^Contact / : /^Membership application /,
    })
    .click();
  await page.getByRole("button", { name: /^Continue with/ }).click();
  await page.getByLabel("Form title", { exact: true }).fill(title);
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/admin/forms" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const form = (await response.json()) as FormDto;
  await expect(page).toHaveURL(new RegExp(`/admin/forms/${form.id}$`));
  await expect(
    page.getByRole("textbox", { name: "Introduction", exact: true }),
  ).toBeVisible();
  return form;
}

async function publishForm(page: Page) {
  const published = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith("/publish") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Publish form", exact: true }).click();
  const response = await published;
  expect(response.status()).toBe(200);
  const form = (await response.json()) as FormDto;
  await expect(
    page.getByText(
      "Form published. Visitors now see your latest saved version.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  return form;
}

async function membershipJourney(page: Page, browser: Browser, origin: string) {
  const form = await createForm(
    page,
    "membership",
    "Synthetic membership application",
  );
  await publishForm(page);
  const context = await browser.newContext();
  try {
    const applicant = await context.newPage();
    const applicantEmail = `form-applicant-${randomUUID()}@example.test`;
    await applicant.goto("/sign-in?next=/membership");
    await expect(applicant.getByLabel("Your name")).toHaveCount(0);
    await applicant.getByLabel("Email address").fill(applicantEmail);
    await applicant
      .getByRole("button", { name: "Send verification code" })
      .click();
    await expect(applicant.getByLabel("Verification code")).toBeVisible();
    const code = (await mailText(applicantEmail)).match(/\b\d{8}\b/)?.[0];
    if (!code) throw new Error("The local verification message has no code.");
    await applicant.getByLabel("Verification code").fill(code);
    await applicant.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(applicant).toHaveURL(`${origin}/membership`);
    await expect(
      applicant.getByRole("heading", { name: form.draft.title, exact: true }),
    ).toBeVisible();
    await expect(
      applicant.getByRole("button", {
        name: "Apply for membership",
        exact: true,
      }),
    ).toHaveCount(0);
    expect(
      (
        await applicant.request.post("/api/membership", {
          headers: { origin },
          data: {},
        })
      ).status(),
    ).toBe(409);
    await applicant
      .getByLabel("Your name", { exact: false })
      .fill("Synthetic Form Applicant");
    await applicant
      .getByLabel("Why would you like to join?", { exact: false })
      .fill("To volunteer in this synthetic local acceptance journey.");
    const accepted = applicant.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/forms/${form.id}/submit`,
    );
    await applicant
      .getByRole("button", { name: "Submit application", exact: true })
      .click();
    expect((await accepted).status()).toBe(201);
    await expect(
      applicant.getByRole("heading", {
        name: "Application sent",
        exact: true,
      }),
    ).toBeVisible();
    const me = (await applicant.request
      .get("/api/me")
      .then((response) => response.json())) as {
      membership: { status: string; role: string };
      capabilities: string[];
    };
    expect(me.membership).toMatchObject({ status: "pending", role: "member" });
    expect(me.capabilities).toEqual([]);
    expect(
      (
        await applicant.request.get(`/api/admin/forms/${form.id}/submissions`)
      ).status(),
    ).toBe(403);
  } finally {
    await context.close();
  }
}

export async function formsJourney({
  page,
  publicPage,
  browser,
  cmsPageId,
  origin,
}: {
  page: Page;
  publicPage: Page;
  browser: Browser;
  cmsPageId: string;
  origin: string;
}) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const form = await createForm(page, "contact", "Synthetic contact form");
  expect((await publicPage.request.get(`/api/forms/${form.id}`)).status()).toBe(
    404,
  );
  await page
    .getByRole("textbox", { name: "Introduction", exact: true })
    .fill("Tell our synthetic club how you would like to take part.");
  await page.getByRole("tab", { name: "Design", exact: true }).click();
  await page
    .getByRole("group", { name: "Columns", exact: true })
    .getByRole("button", { name: "Two on wide screens", exact: true })
    .click();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Draft saved. Publish when it is ready for visitors.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  const options = page.getByRole("region", { name: "Form settings" });
  const keepFor = options.getByLabel("Keep responses for (days)", {
    exact: true,
  });
  await keepFor.fill("45");
  await options.getByRole("button", { name: "Save", exact: true }).click();
  await expect(options.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Emails", exact: true }).click();
  const emails = page.getByRole("region", { name: /^Emails for / });
  const recipient = `form-reviewer-${randomUUID()}@example.test`;
  await emails.getByLabel("Send to", { exact: true }).fill(recipient);
  await emails
    .getByRole("switch", { name: "Send a thank-you email", exact: true })
    .check();
  await emails.getByRole("button", { name: "Save", exact: true }).click();
  await expect(emails.getByText("Saved", { exact: true })).toBeVisible();
  // Saving the Emails tab keeps what the Settings tab saved, on the server and
  // on screen.
  const stored = await page.request.get(`/api/admin/forms/${form.id}/settings`);
  expect(await stored.json()).toMatchObject({
    recipients: [recipient],
    retentionDays: 45,
    thankYou: true,
  });
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await expect(keepFor).toHaveValue("45");
  await page.getByRole("tab", { name: "Developer", exact: true }).click();
  await configureFormWebhook(page, form.id);
  // Publish sits with the questions; the Settings, Emails and Developer tabs
  // each have their own Save.
  await page.getByRole("tab", { name: "Questions", exact: true }).click();
  await publishForm(page);
  await page.screenshot({
    path: ".local/forms-builder-desktop.png",
    fullPage: true,
    mask: [page.locator(".admin-account")],
  });

  await page.goto(`/admin/website/${cmsPageId}?locale=en`);
  await page
    .frameLocator(".editor-canvas iframe")
    .locator(".cms-hero h1")
    .click();
  await page
    .frameLocator(".editor-canvas iframe")
    .getByRole("button", { name: "Add block after Hero", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add Form block", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Reusable form", exact: true })
    .selectOption(form.id);
  await expect(
    page
      .frameLocator(".editor-canvas iframe")
      .getByRole("heading", { name: form.draft.title, exact: true }),
  ).toBeVisible();
  await expect(
    page
      .frameLocator(".editor-canvas iframe")
      .getByRole("button", { name: "Send message", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Draft saved. Your public page has not changed.", {
      exact: true,
    }),
  ).toBeVisible();
  await publishFromEditor(page);

  await publicPage.goto(`/forms/${form.id}`);
  await expect(
    publicPage.getByRole("heading", { name: form.draft.title, exact: true }),
  ).toBeVisible();
  await publicPage.setViewportSize({ width: 1440, height: 1000 });
  const fields = publicPage.locator('.forms-fields[data-layout="two-column"]');
  await expect(fields).toBeVisible();
  const positions = () =>
    fields.evaluate((element) =>
      Array.from(element.children)
        .slice(0, 2)
        .map((field) => ({
          left: field.getBoundingClientRect().left,
          top: field.getBoundingClientRect().top,
        })),
    );
  const desktopFields = await positions();
  expect(desktopFields[0].top).toBe(desktopFields[1].top);
  expect(desktopFields[1].left).toBeGreaterThan(desktopFields[0].left);
  await publicPage.screenshot({
    path: ".local/forms-public-desktop.png",
    fullPage: true,
  });
  await publicPage.setViewportSize({ width: 390, height: 844 });
  const phoneFields = await positions();
  expect(phoneFields[0].left).toBe(phoneFields[1].left);
  expect(phoneFields[1].top).toBeGreaterThan(phoneFields[0].top);
  expect(
    await publicPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await publicPage.screenshot({
    path: ".local/forms-public-mobile.png",
    fullPage: true,
  });
  await publicPage.goto("/pages/en/home");
  const renderedForm = publicPage.locator(".forms-public");
  // Sending too early lists what is missing and marks each question; nothing is sent.
  await renderedForm
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  const problems = renderedForm.locator(".forms-error-summary");
  await expect(problems).toContainText("3 answers need your attention");
  await expect(problems).toBeFocused();
  await expect(
    renderedForm.getByText("Enter your email address.", { exact: true }),
  ).toBeVisible();
  await problems
    .getByRole("button", { name: "Your email", exact: true })
    .click();
  const emailBox = renderedForm.getByLabel("Your email", { exact: false });
  await expect(emailBox).toBeFocused();
  await expect(emailBox).toHaveAttribute("aria-invalid", "true");
  await emailBox.fill("synthetic-contact@");
  await emailBox.blur();
  await expect(
    renderedForm.getByText("Enter an email address like name@example.org.", {
      exact: true,
    }),
  ).toBeVisible();
  await renderedForm.getByLabel("Your name", { exact: false }).fill("=1+1");
  await renderedForm
    .getByLabel("Your email", { exact: false })
    .fill("synthetic-contact@example.test");
  const message = "A private synthetic message for the local form journey.";
  await renderedForm.getByLabel("Your message", { exact: false }).fill(message);
  await expect(problems).toHaveCount(0);
  let committedReceipt: SubmissionReceipt | undefined;
  let originalInput: ReturnType<typeof formSubmitSchema.parse> | undefined;
  await publicPage.route(
    `**/api/forms/${form.id}/submit`,
    async (route) => {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      committedReceipt = (await committed.json()) as SubmissionReceipt;
      originalInput = formSubmitSchema.parse(
        withoutCheck(route.request().postDataJSON()),
      );
      // The database transaction completed, but its response never reaches the UI.
      await route.abort("failed");
    },
    { times: 1 },
  );
  await renderedForm
    .getByRole("button", { name: "Send message", exact: true })
    .click();
  await expect(
    renderedForm.getByRole("button", { name: "Retry response", exact: true }),
  ).toBeVisible();
  await expect(
    renderedForm.getByRole("button", { name: "Edit response", exact: true }),
  ).toBeVisible();
  await expect(
    renderedForm.getByLabel("Your message", { exact: false }),
  ).toBeDisabled();
  await expect(
    renderedForm.getByLabel("Your message", { exact: false }),
  ).toHaveValue(message);
  const retry = renderedForm.getByRole("button", {
    name: "Retry response",
    exact: true,
  });
  await expect(retry).toBeEnabled();
  // Retrying first waits for a fresh spam check solved in the browser: at least
  // CHECK_MIN_FILL_MS (3 s) after its challenge plus the proof of work, which a
  // busy CI runner can stretch past the 10 s action timeout. Wait for the POST
  // itself, registered before the click, then for its answer.
  const retried = publicPage.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === `/api/forms/${form.id}/submit`,
    { timeout: 30_000 },
  );
  await retry.click();
  const retriedRequest = await retried;
  const response = await retriedRequest.response();
  if (!response) throw new Error("The retried response did not arrive.");
  expect(response.status()).toBe(200);
  const receipt = (await response.json()) as SubmissionReceipt;
  const input = formSubmitSchema.parse(
    withoutCheck(retriedRequest.postDataJSON()),
  );
  expect(input).toEqual(originalInput);
  expect(receipt).toMatchObject({ id: committedReceipt?.id, duplicate: true });
  await expect(
    renderedForm.getByText("Your message has been received.", { exact: true }),
  ).toBeVisible();
  // The confirmation takes focus so it is seen and read out.
  await expect(renderedForm.getByRole("status")).toBeFocused();
  const savedResponses = (await page.request
    .get(`/api/admin/forms/${form.id}/submissions`)
    .then((result) => result.json())) as SubmissionList;
  expect(savedResponses.submissions).toHaveLength(1);
  // Replay is unchanged: a checked response reusing the key with different
  // answers is still a conflict, not a second response.
  const mismatch = await publicPage.request.post(
    `/api/forms/${form.id}/submit`,
    {
      headers: { origin },
      data: await withSubmissionCheck(
        publicPage.request,
        { form: form.id },
        {
          ...input,
          answers: { ...input.answers, message: "A different entry" },
        },
      ),
    },
  );
  expect(mismatch.status()).toBe(409);
  expect(
    (
      await publicPage.request.get(`/api/admin/forms/submissions/${receipt.id}`)
    ).status(),
  ).toBe(401);
  expect(
    (
      await publicPage.request.get(
        `/api/admin/forms/${form.id}/submissions/export`,
      )
    ).status(),
  ).toBe(401);

  await runTestNotifications(origin);
  const notification = await mailText(recipient);
  expect(notification).toContain(
    `${origin}/admin/forms/${form.id}/submissions/${receipt.id}`,
  );
  expect(notification).not.toContain(message);
  // The visitor gets the form's confirmation message, never their answers.
  const thankYou = await mailText("synthetic-contact@example.test");
  expect(thankYou).toContain("Your message has been received.");
  expect(thankYou).not.toContain(message);
  await reviewFormWebhook(page, form.id, receipt.id);
  await page.goto(`/admin/forms/${form.id}/submissions/${receipt.id}`);
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  const detail = (await page.request
    .get(`/api/admin/forms/submissions/${receipt.id}`)
    .then((result) => result.json())) as SubmissionDto;
  expect(
    detail.delivery.map((job) => [job.kind, job.status, job.attempts]).sort(),
  ).toEqual([
    ["alert", "sent", 1],
    ["thank_you", "sent", 1],
  ]);
  await expect(
    page.getByText("Thank-you to the visitor", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Review status", exact: true })
    .selectOption("reviewing");
  await page.getByRole("button", { name: "Save status", exact: true }).click();
  await expect(
    page.getByText("Review status saved.", { exact: true }),
  ).toBeVisible();
  await reviewStatusNotice(page, form.id, receipt.id);
  await page
    .getByRole("link", { name: "Back to responses", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/inbox\\?formId=${form.id}`));
  // With one form selected, Response center offers the same protected download.
  await expect(
    page.getByRole("button", {
      name: "Download spreadsheet (CSV)",
      exact: true,
    }),
  ).toBeVisible();
  // The existing per-form export remains available alongside the central inbox.
  await page.goto(`/admin/forms/${form.id}/submissions`);
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("reviewing");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(page.locator(".forms-submission-list li")).toHaveCount(1);
  const exportResponse = page.waitForResponse((result) =>
    new URL(result.url()).pathname.endsWith("/submissions/export"),
  );
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download spreadsheet (CSV)", exact: true })
    .click();
  const exported = await exportResponse;
  expect(exported.status()).toBe(200);
  expect(new URL(exported.url()).searchParams.get("status")).toBe("reviewing");
  expect(exported.headers()["cache-control"]).toContain("no-store");
  const file = await download;
  expect(await file.failure()).toBeNull();
  const filename = await file.path();
  if (!filename) throw new Error("The local CSV download was not saved.");
  expect(await readFile(filename, "utf8")).toContain('"\'=1+1"');

  await reviewClubWebhook(page, publicPage);
  await inboxJourney(page, publicPage, form.id, receipt.id, message);
  await formDeletionJourney(page, publicPage, origin, form.id);
  await formTemplateJourney(page, publicPage);
  await membershipJourney(page, browser, origin);
  await submissionAbuseBoundary(publicPage, form.id, origin, input);
}
