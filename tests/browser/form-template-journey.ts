import { expect, type Page } from "@playwright/test";
import type { FormDto } from "../../src/features/forms/form_types";

/** Extend B02 with an ordinary private template draft and interactive preview. */
export async function formTemplateJourney(page: Page, visitor: Page) {
  await page.goto("/admin/forms");
  await page.getByRole("button", { name: "New form", exact: true }).click();
  const templates = page.getByRole("group", { name: "Form templates" });
  await expect(templates.getByRole("button")).toHaveCount(14);
  await templates.getByRole("button", { name: /^Volunteer interest / }).click();
  await page.getByRole("button", { name: /^Continue with/ }).click();
  await expect(page.locator(".forms-template-description")).toContainText(
    "Includes conditional questions",
  );
  await page
    .getByRole("textbox", { name: "Form title", exact: true })
    .fill("Synthetic volunteer interest");
  const created = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/admin/forms" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create draft", exact: true }).click();
  const result = await created;
  expect(result.status()).toBe(201);
  const form = (await result.json()) as FormDto;
  expect(form.publishedVersionId).toBeNull();
  await expect(page).toHaveURL(new RegExp(`/admin/forms/${form.id}$`));
  const openPreview = page.getByRole("button", {
    name: "Preview",
    exact: true,
  });
  const backToEditing = page.getByRole("button", {
    name: "Back to editing",
    exact: true,
  });
  await openPreview.click();
  const preview = page
    .getByRole("region", { name: "Preview", exact: true })
    .locator(".forms-public");
  await expect(
    preview.getByRole("heading", {
      name: "Synthetic volunteer interest",
      exact: true,
    }),
  ).toBeVisible();
  const followup = preview.getByRole("textbox", {
    name: /Tell us how you would like to help/,
  });
  await expect(followup).toHaveCount(0);
  await backToEditing.click();
  // A card says in a few words when its question is shown.
  const canvas = page.getByRole("region", { name: "Form canvas" });
  await expect(
    canvas.getByText(
      "Shown when “How would you like to help?” is “Something else”",
      { exact: true },
    ),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: /^Edit question \d+: Tell us how you would like to help$/,
    })
    .click();
  // The condition is one sentence, edited on the question itself.
  const sentence = canvas.getByRole("group", {
    name: "Show this question when",
    exact: true,
  });
  await expect(
    sentence.getByRole("combobox", { name: "Answer for condition 1" }),
  ).toHaveValue("Something else");
  await sentence
    .getByRole("button", { name: "Add “and” or “or”", exact: true })
    .click();
  await sentence
    .getByRole("combobox", { name: "And or or", exact: true })
    .selectOption("any");
  await sentence
    .getByRole("combobox", { name: "Question for condition 2", exact: true })
    .selectOption("name");
  await sentence
    .getByRole("combobox", { name: "Comparison for condition 2", exact: true })
    .selectOption({ label: "is" });
  // A line that still waits for its answer says so and is not part of the form.
  await expect(
    sentence.getByText("To finish this condition, type an answer.", {
      exact: true,
    }),
  ).toBeVisible();
  await sentence
    .getByRole("textbox", { name: "Answer for condition 2", exact: true })
    .fill("Synthetic helper");
  await expect(sentence.getByText(/^To finish this condition/)).toHaveCount(0);
  await openPreview.click();
  await preview
    .getByRole("textbox", { name: /Your name/ })
    .fill("Synthetic helper");
  await expect(followup).toBeVisible();
  await preview
    .getByRole("textbox", { name: /Your name/ })
    .fill("Someone else");
  await expect(followup).toHaveCount(0);
  await preview
    .getByRole("combobox", { name: /How would you like to help/ })
    .selectOption("Something else");
  await expect(followup).toBeVisible();
  await followup.fill("Synthetic preview answer only");
  await preview
    .getByRole("button", { name: "Clear preview answers", exact: true })
    .click();
  await expect(followup).toHaveCount(0);
  await backToEditing.click();
  await page
    .getByRole("button", { name: /^Edit question \d+: Phone number$/ })
    .click();
  await page
    .getByRole("button", { name: "Duplicate Phone number", exact: true })
    .click();
  const wording = canvas.getByRole("textbox", {
    name: "Question",
    exact: true,
  });
  await expect(wording).toHaveValue("Phone number (copy)");
  await wording.fill("Alternative phone");
  // A condition that was started but never given its answer is not saved.
  await canvas
    .getByRole("button", { name: "Show only when…", exact: true })
    .click();
  const unfinished = canvas.getByRole("group", {
    name: "Show this question when",
    exact: true,
  });
  await unfinished
    .getByRole("combobox", { name: "Question for condition 1", exact: true })
    .selectOption("name");
  await unfinished
    .getByRole("combobox", { name: "Comparison for condition 1", exact: true })
    .selectOption({ label: "is" });
  await expect(
    unfinished.getByText("To finish this condition, type an answer.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Draft saved. Publish when it is ready for visitors.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("button", { name: /^Edit question \d+: Alternative phone$/ })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Question", exact: true }),
  ).toHaveValue("Alternative phone");
  await expect(
    page.getByRole("group", { name: "Show this question when", exact: true }),
  ).toHaveCount(0);
  const saved = (await page.request
    .get(`/api/admin/forms/${form.id}`)
    .then((response) => response.json())) as FormDto;
  expect(saved.draft.fields).toHaveLength(7);
  expect(new Set(saved.draft.fields.map((field) => field.id)).size).toBe(7);
  expect(
    saved.draft.fields.find(
      (field) => field.label === "Tell us how you would like to help",
    )?.visibility,
  ).toMatchObject({
    mode: "any",
    rules: expect.arrayContaining([
      { fieldId: "name", operator: "equals", value: "Synthetic helper" },
    ]),
  });
  const alternative = saved.draft.fields.find(
    (field) => field.label === "Alternative phone",
  );
  expect(alternative?.visibility).toBeUndefined();
  expect(alternative?.condition).toBeNull();
  expect((await visitor.request.get(`/api/forms/${form.id}`)).status()).toBe(
    404,
  );
  await openPreview.click();
  await preview.screenshot({
    path: ".local/forms-template-preview-desktop.png",
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await preview.getByRole("heading").scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: ".local/forms-template-preview-phone.png" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const origin = new URL(page.url()).origin;
  const createdPage = await page.request.post("/api/admin/cms/content", {
    headers: { origin },
    data: {
      kind: "page",
      locale: "en",
      title: "Volunteer form placement",
      slug: "volunteer-form-placement",
    },
  });
  expect(createdPage.status()).toBe(201);
  const cmsPage = (await createdPage.json()) as { id: string };
  await backToEditing.click();
  await page.getByRole("tab", { name: "Share", exact: true }).click();
  await page
    .getByRole("button", { name: "Add to a website page", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Add form to a page", exact: true })
    .getByRole("link", { name: /Volunteer form placement/ })
    .click();
  await page
    .getByRole("button", { name: "Insert form block", exact: true })
    .click();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Draft saved. Your public page has not changed.", {
      exact: true,
    }),
  ).toBeVisible();
  const placement = (await page.request
    .get(`/api/admin/cms/content/${cmsPage.id}?locale=en`)
    .then((response) => response.json())) as {
    draft: { data: { content: unknown[] } };
  };
  expect(placement.draft.data.content).toEqual([
    expect.objectContaining({
      type: "Form",
      props: expect.objectContaining({ formId: form.id }),
    }),
  ]);
  expect(
    (await visitor.request.get("/pages/en/volunteer-form-placement")).status(),
  ).toBe(404);
}
