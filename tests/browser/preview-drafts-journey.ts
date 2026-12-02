import { expect, type Page } from "@playwright/test";
import type {
  CmsData,
  CmsDetail,
  SiteDraft,
} from "../../src/features/cms/cms_schemas";
import type { ProjectDto } from "../../src/features/projects/project_schemas";

const storyTitle = "Synthetic draft-only story";
const projectTitle = "Synthetic draft-only project";
const liveTitle = "Synthetic published project";
const footerText = "Synthetic draft-only footer";

/**
 * B02: the signed-in previews show saved draft stories, projects, header and
 * footer; the same published page never shows them to visitors.
 */
export async function previewDraftsJourney(
  page: Page,
  visitor: Page,
  origin: string,
) {
  const send = async <T>(
    method: "POST" | "PATCH",
    path: string,
    data: unknown,
  ): Promise<T> => {
    const response = await page.request.fetch(path, {
      method,
      headers: { origin },
      data,
    });
    expect(response.ok(), `${method} ${path}: HTTP ${response.status()}`).toBe(
      true,
    );
    return (await response.json()) as T;
  };
  const savePage = async (
    title: string,
    slug: string,
    content: CmsData["content"],
  ) => {
    const created = await send<CmsDetail>("POST", "/api/admin/cms/content", {
      kind: "page",
      locale: "en",
      title,
      slug,
    });
    return send<CmsDetail>(
      "POST",
      `/api/admin/cms/content/${created.id}/save`,
      {
        locale: "en",
        expectedRevisionId: created.draft.id,
        title,
        slug,
        description: `${title}.`,
        socialImageId: null,
        data: { root: { props: {} }, content },
      },
    );
  };
  const command = (item: CmsDetail) => ({
    locale: "en",
    expectedRevisionId: item.draft.id,
  });
  const story = await savePage(storyTitle, "synthetic-draft-story", [
    { type: "StoryDate", props: { id: "date", version: 1, date: "" } },
  ]);
  let lists = await savePage("Synthetic preview lists", "synthetic-lists", [
    {
      type: "PageCollection",
      props: {
        id: "latest",
        version: 1,
        title: "Latest news",
        introduction: "",
        pageIds: [],
        source: "latest",
        perPage: 24,
        layout: "cards",
        emptyText: "Stories will appear here.",
      },
    },
    {
      type: "ProjectCollection",
      props: {
        id: "projects",
        version: 1,
        title: "Our projects",
        introduction: "",
        status: "all",
        limit: 24,
      },
    },
  ]);
  lists = await send<CmsDetail>(
    "POST",
    `/api/admin/cms/content/${lists.id}/publish`,
    command(lists),
  );
  const project = await send<ProjectDto>("POST", "/api/admin/projects", {
    title: projectTitle,
    summary: "Visible only in the signed-in preview.",
  });
  let live = await send<ProjectDto>("POST", "/api/admin/projects", {
    title: liveTitle,
    summary: "Visible to everyone.",
  });
  const projectAction = (row: ProjectDto) => ({
    expectedVersion: row.version,
    confirmed: true,
  });
  live = await send<ProjectDto>(
    "POST",
    `/api/admin/projects/${live.id}/publish`,
    projectAction(live),
  );
  let site = (await page.request
    .get("/api/admin/cms/site?locale=en")
    .then((response) => response.json())) as SiteDraft;
  const original = site.draft;
  site = await send<SiteDraft>("PATCH", "/api/admin/cms/site", {
    locale: "en",
    expectedVersion: site.version,
    settings: { ...original, footerText },
  });

  await page.setViewportSize({ width: 1440, height: 1000 });
  const preview = await page.goto(
    `/admin/website/preview?locale=en&pageId=${lists.id}`,
  );
  expect(preview?.headers()["cache-control"]).toMatch(/no-store/);
  await expect(
    page.locator(".cms-card").filter({ hasText: storyTitle }),
  ).toBeVisible();
  await expect(
    page.locator(".project-card").filter({ hasText: projectTitle }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: projectTitle })).toHaveCount(0);

  // The single-page preview wears the saved draft header, menu and footer.
  const single = await page.goto(
    `/admin/website/${story.id}/preview?locale=en`,
  );
  expect(single?.headers()["cache-control"]).toMatch(/no-store/);
  await expect(
    page.getByRole("heading", { name: storyTitle, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText(footerText);
  await expect(
    page.locator('header a[href^="/admin/website/preview?locale=en"]').first(),
  ).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }

  // Visitors, and anything cached for them, keep the published lists only.
  await visitor.goto(`/pages/en/${lists.draft.slug}`);
  await expect(visitor.getByText(liveTitle, { exact: true })).toBeVisible();
  await expect(visitor.getByText(storyTitle)).toHaveCount(0);
  await expect(visitor.getByText(projectTitle)).toHaveCount(0);
  await expect(visitor.getByRole("contentinfo")).not.toContainText(footerText);
  await visitor.goto(`/admin/website/${story.id}/preview?locale=en`);
  await expect(visitor).toHaveURL(/\/sign-in/);

  await send(
    "POST",
    `/api/admin/cms/content/${lists.id}/archive`,
    command(lists),
  );
  await send(
    "POST",
    `/api/admin/cms/content/${story.id}/archive`,
    command(story),
  );
  for (const row of [project, live])
    await send(
      "POST",
      `/api/admin/projects/${row.id}/archive`,
      projectAction(row),
    );
  await send("PATCH", "/api/admin/cms/site", {
    locale: "en",
    expectedVersion: site.version,
    settings: original,
  });
}
