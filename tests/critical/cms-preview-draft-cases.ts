import { expect, it } from "vitest";
import type { CmsService } from "../../src/features/cms";
import type {
  AuthorizationService,
  TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { FeatureService } from "../../src/core/features/FeatureService";
import { OrganizationRepository } from "../../src/core/organization/OrganizationRepository";
import type { Database } from "../../src/infrastructure/database/client";
import type { MediaService } from "../../src/features/media/MediaService";
import type {
  Block,
  CmsData,
  CmsDetail,
} from "../../src/features/cms/cms_schemas";
import { CmsRepository } from "../../src/features/cms/CmsRepository";
import { WebsitePreviewService } from "../../src/features/cms/WebsitePreviewService";
import { clubDay, latestStories } from "../../src/features/cms/news";
import {
  draftProjects,
  pageUses,
} from "../../src/features/cms/preview_sources";
import { ProjectReader } from "../../src/features/projects/ProjectReader";
import { ProjectService } from "../../src/features/projects/ProjectService";
import type { ProjectDto } from "../../src/features/projects/project_schemas";
import { previewAccessChecks } from "./cms-preview-access-cases";

type Context = {
  db: Database;
  cms: CmsService;
  media: MediaService;
  authorization: AuthorizationService;
  actor: (name: string) => Promise<TrustedActor>;
  installedClub: () => Promise<{ owner: TrustedActor }>;
};
const data = (content: Block[]): CmsData => ({ root: { props: {} }, content });
const storyDate = (date: string): Block => ({
  type: "StoryDate",
  props: { id: "date", version: 1, date },
});
const latest: Block = {
  type: "PageCollection",
  props: {
    id: "latest",
    version: 1,
    title: "",
    introduction: "",
    pageIds: [],
    source: "latest",
    perPage: 9,
    layout: "cards",
    emptyText: "Stories will appear here.",
  },
};
const projectsBlock = {
  type: "ProjectCollection",
  props: {
    id: "projects",
    version: 1,
    title: "Our projects",
    introduction: "",
    status: "all",
    limit: 6,
  },
} satisfies Block;
const action = (row: ProjectDto) => ({
  expectedVersion: row.version,
  confirmed: true,
});

export function previewDraftChecks(get: () => Context) {
  previewAccessChecks(get);
  it("C03 lists saved draft stories and site parts in the signed-in website preview only", async () => {
    const { db, cms, authorization, actor, installedClub } = get();
    const { owner } = await installedClub();
    const previews = new WebsitePreviewService(
      cms,
      authorization,
      new OrganizationRepository(db),
      new CmsRepository(db),
    );
    const page = async (title: string, blocks: Block[], publish = false) => {
      const created = await cms.create(owner, {
        kind: "page",
        locale: "en",
        title,
        slug: title.toLowerCase().replaceAll(" ", "-"),
      });
      const saved: CmsDetail = await cms.save(owner, {
        id: created.id,
        locale: "en",
        expectedRevisionId: created.draft.id,
        title,
        slug: created.draft.slug,
        description: `${title} summary`,
        socialImageId: null,
        data: data(blocks),
      });
      const command = {
        id: saved.id,
        locale: "en",
        expectedRevisionId: saved.draft.id,
      };
      return publish ? cms.publish(owner, command) : saved;
    };
    const news = await page("News", [latest]);
    await page("Published story", [storyDate("")], true);
    const draft = await page("Draft story", [storyDate("")]);
    await page("Dated draft", [storyDate("2026-03-01")]);
    const plain = await page("Plain draft", []);
    const archived = await page("Archived story", [storyDate("2026-04-01")]);
    await cms.archive(owner, {
      id: archived.id,
      locale: "en",
      expectedRevisionId: archived.draft.id,
    });

    const preview = await previews.selected(owner, {
      locale: "en",
      pageId: news.id,
    });
    const card = (title: string) =>
      preview.cards.find((item) => item.title === title);
    const published = (await cms.publicPageCards("en")).find(
      (item) => item.title === "Published story",
    );
    // A blank date is the first publication day: recorded once published,
    // today for a story that publishing now would date.
    expect(card("Published story")).toMatchObject({
      story: true,
      date: published?.date,
    });
    expect(published?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(card("Draft story")).toMatchObject({
      story: true,
      date: clubDay(new Date(), "Europe/Luxembourg"),
      href: `/admin/website/preview?locale=en&pageId=${draft.id}`,
    });
    expect(card("Dated draft")?.date).toBe("2026-03-01");
    expect(card("Plain draft")?.story).toBe(false);
    expect(card("Archived story")).toBeUndefined();
    expect(
      latestStories(preview.cards, 1, 9).items.map((item) => item.title),
    ).toHaveLength(3);
    // Visitors' lists keep reading published pages only.
    expect(
      (await cms.publicPageCards("en"))
        .filter((item) => item.story)
        .map((item) => item.title),
    ).toEqual(["Published story"]);
    expect(
      (await previews.selected(owner, { locale: "en", pageId: plain.id }))
        .cards,
    ).toEqual([]);

    // The single-page preview gets the saved draft header around the page.
    const header = await cms.create(owner, {
      kind: "header",
      locale: "en",
      title: "Draft header",
      slug: "draft-header",
    });
    const site = await cms.getSite(owner, "en");
    await cms.saveSite(owner, {
      locale: "en",
      expectedVersion: site.version,
      settings: { ...site.draft, headerId: header.id },
    });
    const website = await previews.website(owner, {
      locale: "en",
      cards: true,
    });
    expect(website.site.header).not.toBeNull();
    expect(website.site.homeHref).toBe("/admin/website/preview?locale=en");
    expect(website.cards.map((item) => item.title)).toContain("Draft story");
    expect((await cms.publicSite("en")).header).toBeNull();
    expect((await previews.website(owner, { locale: "en" })).cards).toEqual([]);
    const outsider = await actor("preview-outsider");
    for (const operation of [
      () => previews.website(outsider, { locale: "en", cards: true }),
      () => previews.selected(outsider, { locale: "en", pageId: news.id }),
    ])
      await expect(operation()).rejects.toMatchObject({ status: 403 });
  });

  it("C03 gives saved project drafts to the signed-in preview and keeps the public list published", async () => {
    const { db, media, authorization, actor, installedClub } = get();
    const { owner } = await installedClub();
    const projects = new ProjectService(db, authorization, media);
    let live = await projects.create(owner, {
      title: "Published garden",
      summary: "Live",
      status: "completed",
    });
    live = await projects.change(owner, live.id, "publish", action(live));
    await projects.change(owner, live.id, "save", {
      expectedVersion: live.version,
      content: { ...live.draft, title: "Renamed garden draft" },
    });
    await projects.create(owner, { title: "Draft mentoring", summary: "" });
    const archived = await projects.create(owner, {
      title: "Archived idea",
      summary: "",
    });
    await projects.change(owner, archived.id, "archive", action(archived));

    const items = await draftProjects(projects, owner);
    expect(items.map((item) => item.title).sort()).toEqual([
      "Draft mentoring",
      "Renamed garden draft",
    ]);
    expect(items.map((item) => item.id)).toEqual(
      items.map((item) => item.id).sort(),
    );
    // Like public cards, preview cards never carry the chosen detail page.
    for (const item of items) expect(item).not.toHaveProperty("detailPageId");
    expect(
      (await new ProjectReader(db).publicList()).map((item) => item.title),
    ).toEqual(["Published garden"]);
    expect(
      await draftProjects(projects, await actor("projects-outsider")),
    ).toEqual([]);
    await new FeatureService(db, authorization).configure(owner, {
      key: "projects",
      enabled: false,
      expectedVersion: 0,
      confirmed: true,
    });
    expect(await draftProjects(projects, owner)).toEqual([]);

    const empty = data([]);
    const columns = data([
      {
        type: "Columns",
        props: {
          id: "columns",
          version: 1,
          ratio: "balanced",
          left: [projectsBlock],
          right: [],
        },
      },
    ]);
    expect(pageUses({ data: columns, sections: {} }, "ProjectCollection")).toBe(
      true,
    );
    expect(
      pageUses(
        { data: empty, sections: { s: data([latest]) } },
        "PageCollection",
      ),
    ).toBe(true);
    expect(pageUses({ data: empty, sections: {} }, "PageCollection")).toBe(
      false,
    );
  });
}
