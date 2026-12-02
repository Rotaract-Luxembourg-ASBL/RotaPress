import { expect, type Page } from "@playwright/test";
import sharp from "sharp";
import type { CmsDetail, SiteDraft } from "../../src/features/cms/cms_schemas";
import type {
  FormDto,
  PublicFormDto,
} from "../../src/features/forms/form_types";
import type { MediaAssetDto } from "../../src/features/media/media_schemas";
import {
  publishDialogName,
  publishWebsite,
  saveWebsiteSettings,
} from "./website-workspace-journey";

/** B02: one short dialog; what is ticked takes effect only on Publish. */
export async function websitePublicationJourney(
  page: Page,
  visitor: Page,
  origin: string,
) {
  const current = async () =>
    (await page.request
      .get("/api/admin/cms/site?locale=en")
      .then((response) => response.json())) as SiteDraft;
  const before = await current();
  const uploaded = await page.request.post("/api/admin/media", {
    headers: { origin },
    multipart: {
      title: "Synthetic private favicon",
      visibility: "private",
      file: {
        name: "synthetic-favicon.png",
        mimeType: "image/png",
        buffer: await sharp({
          create: {
            width: 32,
            height: 32,
            channels: 3,
            background: "#245d68",
          },
        })
          .png()
          .toBuffer(),
      },
    },
  });
  expect(uploaded.status()).toBe(201);
  const asset = (await uploaded.json()) as MediaAssetDto;
  expect(asset.visibility).toBe("private");
  const saved = await page.request.post("/api/admin/cms/site", {
    headers: { origin },
    data: {
      locale: "en",
      expectedVersion: before.version,
      settings: {
        ...before.draft,
        branding: { ...before.draft.branding, iconId: asset.id },
      },
    },
  });
  expect(saved.ok()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin/website?tab=menus");
  await page
    .getByRole("textbox", { name: "Link label", exact: true })
    .first()
    .fill("Club home");
  await saveWebsiteSettings(page);
  const trigger = page.getByRole("button", {
    name: "Publish website",
    exact: true,
  });
  const dialog = page.getByRole("dialog", { name: publishDialogName });
  const websiteDialog = page.getByRole("dialog", {
    name: "Publish website?",
    exact: true,
  });
  const menuDialog = page.getByRole("dialog", {
    name: "Publish menu?",
    exact: true,
  });
  const wholeWebsite = dialog.getByRole("button", {
    name: "Publish the whole website",
    exact: true,
  });
  const menuOnly = dialog.getByRole("button", {
    name: "Publish the menu only",
    exact: true,
  });
  const items = dialog.getByRole("region", { name: "Also published" });
  const imageConsent = dialog.getByRole("checkbox", {
    name: `Make public: ${asset.title}`,
    exact: true,
  });
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });
  // Opened after a menu change, the dialog offers the menu on its own first.
  await trigger.click();
  await expect(menuDialog).toBeVisible();
  await expect(publish).toBeEnabled();
  await expect(items).toHaveCount(0);
  await wholeWebsite.click();
  await expect(websiteDialog).toBeVisible();
  await expect(items.getByText(asset.title, { exact: true })).toBeVisible();
  await expect(items.getByText(/Browser icon \(favicon\)/)).toBeVisible();
  // What the website needs is ticked to begin with; without it, nothing publishes.
  await expect(imageConsent).toBeChecked();
  await expect(publish).toBeEnabled();
  await imageConsent.uncheck();
  await expect(publish).toBeDisabled();
  await expect(
    items.getByText("The website needs this file. Tick it to publish.", {
      exact: true,
    }),
  ).toBeVisible();
  // Changing what is published starts again from what the website needs.
  await menuOnly.click();
  await expect(menuDialog).toBeVisible();
  await expect(publish).toBeEnabled();
  await expect(items).toHaveCount(0);
  await wholeWebsite.click();
  await expect(imageConsent).toBeChecked();
  await menuOnly.click();
  await expect(
    menuDialog.getByText(
      "Only the menu changes. Your other drafts stay private.",
      { exact: true },
    ),
  ).toBeVisible();
  await publish.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Menu published. Your other saved changes remain drafts.", {
      exact: true,
    }),
  ).toBeVisible();
  const afterMenu = await current();
  expect(afterMenu.published?.navigation[0].label).toBe("Club home");
  expect(afterMenu.published?.branding).toEqual(before.published?.branding);
  expect(afterMenu.draft.branding.iconId).toBe(asset.id);
  expect((await visitor.request.get(`/media/${asset.id}`)).status()).toBe(404);
  await visitor.setViewportSize({ width: 1440, height: 1000 });
  await visitor.goto("/");
  await expect(
    visitor
      .locator("header")
      .getByRole("link", { name: "Club home", exact: true }),
  ).toBeVisible();

  const createdForm = await page.request.post("/api/admin/forms", {
    headers: { origin },
    data: {
      kind: "contact",
      templateId: "contact",
      title: "Website review contact",
    },
  });
  expect(createdForm.status()).toBe(201);
  const form = (await createdForm.json()) as FormDto;
  const formConsent = page.getByRole("checkbox", {
    name: `Publish form: ${form.draft.title}`,
    exact: true,
  });
  const questions = dialog.getByText(`Questions in ${form.draft.title}`, {
    exact: true,
  });
  const homeId = afterMenu.draft.homePageId!;
  const home = (await page.request
    .get(`/api/admin/cms/content/${homeId}?locale=en`)
    .then((response) => response.json())) as CmsDetail;
  const homeSaved = await page.request.post(
    `/api/admin/cms/content/${homeId}/save`,
    {
      headers: { origin },
      data: {
        locale: "en",
        expectedRevisionId: home.draft.id,
        title: home.draft.title,
        slug: home.draft.slug,
        description: home.draft.description,
        socialImageId: home.draft.socialImageId,
        data: {
          ...home.draft.data,
          content: [
            ...home.draft.data.content,
            {
              type: "Form",
              props: {
                id: "website-review-contact",
                version: 1,
                formId: form.id,
              },
            },
          ],
        },
      },
    },
  );
  expect(homeSaved.ok(), await homeSaved.text()).toBe(true);
  const assertPrivate = async () => {
    expect((await visitor.request.get(`/media/${asset.id}`)).status()).toBe(
      404,
    );
    expect((await visitor.request.get(`/api/forms/${form.id}`)).status()).toBe(
      404,
    );
    expect((await current()).published).toEqual(afterMenu.published);
    const detail = (await page.request
      .get(`/api/admin/cms/content/${homeId}?locale=en`)
      .then((response) => response.json())) as CmsDetail;
    expect(detail.publishedRevisionId).toBe(home.publishedRevisionId);
  };
  await trigger.click();
  await wholeWebsite.click();
  await expect(websiteDialog).toBeVisible();
  await expect(formConsent).toBeChecked();
  await expect(imageConsent).toBeChecked();
  await expect(publish).toBeEnabled();
  await expect(
    dialog.getByRole("link", { name: "Preview", exact: true }),
  ).toHaveAttribute("href", "/admin/website/preview?locale=en");
  // The questions and every page stay one click away, folded under Details.
  await dialog.getByText("Details", { exact: true }).click();
  await questions.click();
  await expect(
    dialog.getByRole("textbox", { name: /Your message/ }),
  ).toBeVisible();
  await formConsent.uncheck();
  await expect(publish).toBeDisabled();
  await formConsent.check();
  // Ticks alone publish nothing.
  await assertPrivate();
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await assertPrivate();

  await trigger.click();
  await wholeWebsite.click();
  await expect(websiteDialog).toBeVisible();
  await expect(imageConsent).toBeChecked();
  await expect(formConsent).toBeChecked();
  // Another editor changes a listed form. The whole publication must fail.
  const changedDefinition = {
    ...form.draft,
    description:
      "The latest saved questions require a fresh publication review.",
  };
  const changedForm = await page.request.post(
    `/api/admin/forms/${form.id}/save`,
    {
      headers: { origin },
      data: {
        expectedRevision: form.draftRevision,
        definition: changedDefinition,
      },
    },
  );
  expect(changedForm.ok()).toBe(true);
  const latestForm = (await changedForm.json()) as FormDto;
  await publish.click();
  await expect(dialog).toBeVisible();
  // The tick does not carry over to questions that were not on screen.
  await expect(formConsent).not.toBeChecked();
  await expect(
    items.getByText("Changed since you opened this. Tick to include it.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(imageConsent).toBeChecked();
  await expect(publish).toBeDisabled();
  await assertPrivate();
  await dialog
    .getByRole("button", { name: "Check again", exact: true })
    .click();
  await expect(formConsent).not.toBeChecked();
  await expect(publish).toBeDisabled();
  await dialog.getByText("Details", { exact: true }).click();
  await questions.click();
  await expect(
    dialog.getByText(changedDefinition.description, { exact: true }),
  ).toBeVisible();
  await formConsent.check();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    expect(
      await dialog.evaluate(
        (element) =>
          [element, ...element.querySelectorAll<HTMLElement>("*")].filter(
            (item) => {
              const style = getComputedStyle(item);
              return (
                ["auto", "scroll"].includes(style.overflowY) &&
                item.scrollHeight > item.clientHeight + 1
              );
            },
          ).length,
      ),
    ).toBeLessThanOrEqual(1);
    await dialog.locator(".dialog-body").evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({
      path: `.local/website-publication-${width}.png`,
    });
  }
  await publish.click();
  await expect(dialog).toHaveCount(0);
  expect((await current()).published?.branding.iconId).toBe(asset.id);
  const publicForm = (await visitor.request
    .get(`/api/forms/${form.id}`)
    .then((response) => response.json())) as PublicFormDto;
  expect(publicForm.definition).toEqual(changedDefinition);
  await visitor.reload();
  await expect(
    visitor.locator(`link[rel="icon"][href="/media/${asset.id}"]`),
  ).toHaveCount(1);
  await expect(
    visitor.getByRole("textbox", { name: /Your message/ }).last(),
  ).toBeVisible();
  expect((await visitor.request.get(`/media/${asset.id}`)).status()).toBe(200);

  // A public form keeps its live questions unless its new ones are ticked.
  const optionalSave = await page.request.post(
    `/api/admin/forms/${form.id}/save`,
    {
      headers: { origin },
      data: {
        expectedRevision: latestForm.draftRevision,
        definition: {
          ...changedDefinition,
          description: "Optional unpublished form changes.",
        },
      },
    },
  );
  expect(optionalSave.ok()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await publishWebsite(page);
  const keptForm = (await visitor.request
    .get(`/api/forms/${form.id}`)
    .then((response) => response.json())) as PublicFormDto;
  expect(keptForm.versionId).toBe(publicForm.versionId);
  expect(keptForm.definition).toEqual(changedDefinition);
}
