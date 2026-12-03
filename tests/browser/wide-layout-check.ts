import { expect, type Page } from "@playwright/test";
import type { CmsDetail } from "../../src/features/cms/cms_schemas";

const slug = "wide-layout-check";

/**
 * A home-style page with a website-width hero, a band, a soft-cornered section
 * and a website-width cover: no sideways scroll on a phone or a large screen,
 * the cover text lines up with the page column, and soft corners stay boxed.
 */
export async function expectWideHomeLayout(
  page: Page,
  visitor: Page,
  origin: string,
  assetId: string,
) {
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, {
      headers: { origin },
      data,
    });
    expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true);
    return (await response.json()) as CmsDetail;
  };
  const created = await post("/api/admin/cms/content", {
    kind: "page",
    locale: "en",
    title: "Wide layout check",
    slug,
  });
  const words =
    "Volunteers meet every month to plan service projects, share skills and welcome new members to the club.";
  const saved = await post(`/api/admin/cms/content/${created.id}/save`, {
    locale: "en",
    expectedRevisionId: created.draft.id,
    title: "Wide layout check",
    slug,
    description: "",
    socialImageId: null,
    data: {
      root: { props: {} },
      content: [
        {
          type: "HeroSlider",
          props: {
            id: "hero",
            version: 1,
            design: { width: "viewport", corners: "square" },
            label: "Our community",
            position: "left",
            height: "tall",
            presentation: "overlay",
            items: [
              {
                title: "People taking action together.",
                body: words,
                assetId,
                alt: "Synthetic club image",
                buttonLabel: "",
                buttonHref: "",
              },
            ],
          },
        },
        {
          type: "CallToAction",
          props: {
            id: "band",
            version: 1,
            design: { tone: "soft", spacing: "comfortable" },
            title: "Join a project",
            text: words,
            label: "",
            href: "",
          },
        },
        {
          type: "CallToAction",
          props: {
            id: "boxed",
            version: 1,
            design: { tone: "paper", spacing: "comfortable", corners: "soft" },
            title: "Support our work",
            text: words,
            label: "",
            href: "",
          },
        },
        {
          type: "Cover",
          props: {
            id: "cover",
            version: 1,
            design: { width: "viewport" },
            presentation: "section",
            title: "A year of service",
            body: words,
            buttonLabel: "",
            buttonHref: "",
            assetId,
            tone: "ink",
            padding: "medium",
            alignment: "left",
          },
        },
      ],
    },
  });
  const published = await post(`/api/admin/cms/content/${saved.id}/publish`, {
    locale: "en",
    expectedRevisionId: saved.draft.id,
  });
  const viewport = visitor.viewportSize();
  for (const width of [390, 1920]) {
    await visitor.setViewportSize({ width, height: 1000 });
    await visitor.goto(`/pages/en/${slug}`);
    await expect(
      visitor.getByRole("heading", { name: "A year of service" }),
    ).toBeVisible();
    const layout = await visitor.evaluate(() => {
      const root = document.documentElement;
      const box = (selector: string) =>
        document.querySelector(selector)!.getBoundingClientRect();
      const boxed = document.querySelector('[data-corners="soft"]')!;
      return {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        mainLeft: box("main").left,
        coverCopyLeft: box(".cms-cover-copy").left,
        boxedRadius: parseFloat(getComputedStyle(boxed).borderTopLeftRadius),
      };
    });
    expect(
      layout.scrollWidth,
      `sideways scroll at ${width}px`,
    ).toBeLessThanOrEqual(layout.clientWidth);
    expect(layout.boxedRadius).toBeGreaterThan(0);
    if (width === 1920)
      expect(Math.abs(layout.coverCopyLeft - layout.mainLeft)).toBeLessThan(1);
  }
  if (viewport) await visitor.setViewportSize(viewport);
  await post(`/api/admin/cms/content/${published.id}/archive`, {
    locale: "en",
    expectedRevisionId: published.draft.id,
  });
  expect((await visitor.request.get(`/pages/en/${slug}`)).status()).toBe(404);
}
