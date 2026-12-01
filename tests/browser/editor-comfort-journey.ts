import { expect, type Page } from "@playwright/test";
import type { CmsDetail } from "../../src/features/cms/cms_schemas";

/**
 * B02: the editor's everyday controls. A labelled Add block button, a library
 * that opens on text blocks, a save status that follows the work, named width
 * buttons and plain page settings, by keyboard and at phone width.
 */
export async function editorComfortJourney(page: Page, origin: string) {
  const created = await page.request.post("/api/admin/cms/content", {
    headers: { origin },
    data: { kind: "page", locale: "en", title: "Editor comfort page" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const content = (await created.json()) as CmsDetail;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/admin/website/${content.id}?locale=en`);
  const toolbar = page.locator(".editor-toolbar");
  await expect(toolbar).toBeVisible();

  // Saved, and not public yet: both answers sit under the page name.
  const status = toolbar.getByRole("status");
  await expect(status).toContainText("Saved · Draft");
  await expect(status).toContainText("English");

  // An empty page opens the library on the blocks people add most.
  const add = toolbar.getByRole("button", { name: "Add blocks", exact: true });
  await expect(add).toHaveText("Add block");
  const library = page.getByRole("complementary", {
    name: "Block library",
    exact: true,
  });
  await expect(library.getByRole("heading", { level: 3 }).first()).toHaveText(
    "Text & basics",
  );
  await expect(
    library
      .locator("section")
      .filter({
        has: page.getByRole("heading", { name: "Text & basics", exact: true }),
      })
      .getByRole("button")
      .first(),
  ).toHaveAccessibleName("Add Heading block");
  await library.getByLabel("Search blocks", { exact: true }).fill("paragraph");
  await expect(library.locator(".editor-library-result-count")).toHaveText(
    "1 block matching your search",
  );

  // Keyboard: the found block is reachable and inserts with Enter.
  const text = library.getByRole("button", {
    name: "Add Text block",
    exact: true,
  });
  await text.focus();
  await page.keyboard.press("Enter");
  await expect(status).toHaveText(/^Unsaved changes/);
  await expect(status).toHaveAttribute("data-state", "dirty");
  // Nothing about the state is left to a hover-only tooltip.
  await expect(status).not.toHaveAttribute("title");
  await page.keyboard.press("Control+S");
  await expect(
    page.getByText("Draft saved. Your public page has not changed.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(status).toContainText("Saved · Draft");

  // Width buttons are named, and say which one is on.
  const stage = page.getByRole("region", { name: "Page canvas", exact: true });
  const phone = stage.getByRole("button", {
    name: "Mobile canvas width",
    exact: true,
  });
  await expect(phone).toHaveText("Phone");
  await phone.click();
  await expect(phone).toHaveAttribute("aria-pressed", "true");
  await stage
    .getByRole("button", { name: "Desktop canvas width", exact: true })
    .click();

  // Page settings use everyday words.
  await toolbar
    .getByRole("button", { name: "Page settings", exact: true })
    .click();
  const settings = page.getByRole("complementary", {
    name: "Page and block settings",
    exact: true,
  });
  await expect(
    settings.getByLabel("Page address", { exact: true }),
  ).toHaveValue(content.draft.slug);
  await expect(
    settings.getByRole("textbox", {
      name: "Description for search results",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    settings.getByText(/SEO|slug/i).filter({ visible: true }),
  ).toHaveCount(0);

  // Phone: the toolbar keeps Add block, the status and Publish within the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(add).toBeVisible();
  await expect(status).toBeVisible();
  expect(
    await toolbar.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
}
