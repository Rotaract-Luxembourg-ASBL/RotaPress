import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { cmsVariant } from "@schema/cms";
import type { CmsService } from "../../src/features/cms";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import type { CmsDetail } from "../../src/features/cms/cms_schemas";
import type { Database } from "../../src/infrastructure/database/client";
import { latestStories } from "../../src/features/cms/news";

export function newsChecks(
  get: () => {
    db: Database;
    cms: CmsService;
    installedClub: () => Promise<{ owner: TrustedActor }>;
  },
) {
  it("C03 dates published stories, lists them newest first and keeps drafts out of the feed", async () => {
    const { db, cms, installedClub } = get();
    const { owner } = await installedClub();
    const story = async (slug: string, date: string, publish = true) => {
      const created = await cms.create(owner, {
        kind: "page",
        title: slug,
        slug,
        locale: "en",
      });
      const saved = await save(created, date);
      if (publish)
        await cms.publish(owner, {
          id: saved.id,
          locale: "en",
          expectedRevisionId: saved.draft.id,
        });
      return saved;
    };
    const save = (page: CmsDetail, date: string) =>
      cms.save(owner, {
        id: page.id,
        locale: "en",
        expectedRevisionId: page.draft.id,
        title: page.draft.title,
        slug: page.draft.slug,
        description: "",
        socialImageId: null,
        data: {
          root: { props: {} },
          content: [
            { type: "StoryDate", props: { id: "date", version: 1, date } },
          ],
        },
      });
    const firstPublished = async (id: string) =>
      (
        await db
          .select({ at: cmsVariant.firstPublishedAt })
          .from(cmsVariant)
          .where(eq(cmsVariant.contentId, id))
      )[0]?.at;

    const older = await story("older-story", "2021-06-14");
    const newer = await story("newer-story", "2024-03-09");
    const undated = await story("undated-story", "");
    const draft = await story("draft-story", "2030-01-01", false);
    const plain = await cms.create(owner, {
      kind: "page",
      title: "Not a story",
      slug: "not-a-story",
      locale: "en",
    });
    await cms.publish(owner, {
      id: plain.id,
      locale: "en",
      expectedRevisionId: plain.draft.id,
    });

    // The first publication is recorded once and survives unpublish and republish.
    const firstAt = await firstPublished(older.id);
    expect(firstAt).toBeInstanceOf(Date);
    expect(await firstPublished(draft.id)).toBeNull();
    await cms.unpublish(owner, {
      id: older.id,
      locale: "en",
      expectedRevisionId: older.draft.id,
    });
    await cms.publish(owner, {
      id: older.id,
      locale: "en",
      expectedRevisionId: older.draft.id,
    });
    expect(await firstPublished(older.id)).toEqual(firstAt);

    const cards = await cms.publicPageCards("en");
    const today = new Date().toISOString().slice(0, 10);
    const feed = latestStories(cards, 1, 9).items.map((card) => [
      card.title,
      card.date,
    ]);
    // A blank date shows the first publication; drafts and ordinary pages stay out.
    expect(feed.map(([title]) => title)).toEqual([
      "undated-story",
      "newer-story",
      "older-story",
    ]);
    expect(feed[1][1]).toBe("2024-03-09");
    expect(
      Math.abs(Date.parse(feed[0][1]!) - Date.parse(today)),
    ).toBeLessThanOrEqual(86_400_000);
    expect(cards.find((card) => card.title === "Not a story")?.story).toBe(
      false,
    );
    expect(cards.some((card) => card.title === "draft-story")).toBe(false);

    // A saved but unpublished date change is private until published.
    const edited = await save(newer, "2019-01-01");
    let live = await cms.publicPageCards("en");
    expect(live.find((card) => card.title === "newer-story")?.date).toBe(
      "2024-03-09",
    );
    expect((await cms.publicPage("en", "newer-story"))?.publishedOn).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
    await cms.publish(owner, {
      id: edited.id,
      locale: "en",
      expectedRevisionId: edited.draft.id,
    });
    live = await cms.publicPageCards("en");
    expect(live.find((card) => card.title === "newer-story")?.date).toBe(
      "2019-01-01",
    );

    // Paging covers every story; an out-of-range page shows the last one.
    const paged = latestStories(live, 9, 2);
    expect(paged).toMatchObject({ page: 2, pages: 2, total: 3 });
    expect(paged.items.map((card) => card.title)).toEqual(["newer-story"]);
    expect(undated.id).toBeTruthy();
  });
}
