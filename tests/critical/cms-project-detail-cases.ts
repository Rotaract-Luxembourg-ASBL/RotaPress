import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import sharp from "sharp";
import { expect, it } from "vitest";
import { cmsContent } from "@schema/cms";
import { mediaAsset, mediaUsage } from "@schema/media";
import { project } from "@schema/projects";
import type { CmsService } from "../../src/features/cms";
import type { CmsDetail } from "../../src/features/cms/cms_schemas";
import type { MediaService } from "../../src/features/media";
import type {
  AuthorizationService,
  TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import type { Database } from "../../src/infrastructure/database/client";
import { EventModuleService } from "../../src/features/events/EventModuleService";
import { EventService } from "../../src/features/events/EventService";
import { ProjectPageService } from "../../src/features/projects/ProjectPageService";
import { ProjectReader } from "../../src/features/projects/ProjectReader";
import { ProjectService } from "../../src/features/projects/ProjectService";
import {
  projectContentSchema,
  type ProjectDto,
} from "../../src/features/projects/project_schemas";
import { projectStarterPage } from "../../src/features/projects/project_page";

type Context = {
  db: Database;
  migrator: Database;
  cms: CmsService;
  media: MediaService;
  authorization: AuthorizationService;
  actor: (label: string) => Promise<TrustedActor>;
  installedClub: () => Promise<{ owner: TrustedActor }>;
};
const story = {
  title: "Kleeschen",
  summary: "Saint Nicholas visits children every December.",
  status: "recurring" as const,
};
const action = (row: ProjectDto) => ({
  expectedVersion: row.version,
  confirmed: true,
});
const pageAction = (page: CmsDetail) => ({
  id: page.id,
  locale: page.locale,
  expectedRevisionId: page.draft.id,
});

export function projectDetailPageChecks(get: () => Context) {
  it("C03 links a project to its club's published website page and never to a draft, a site part or an unknown page", async () => {
    const c = get();
    const { owner } = await c.installedClub();
    const projects = new ProjectService(c.db, c.authorization, c.media);
    const reader = new ProjectReader(c.db);
    let page = await c.cms.create(owner, {
      kind: "page",
      title: "Kleeschen",
      slug: "kleeschen",
      locale: "en",
    });
    const unavailable = { code: "PROJECT_DETAIL_PAGE_UNAVAILABLE" };
    // An ID from another installation (each installation is one club) is unknown here.
    await expect(
      projects.create(owner, { ...story, detailPageId: randomUUID() }),
    ).rejects.toMatchObject(unavailable);
    let header = await c.cms.create(owner, {
      kind: "header",
      title: "Header",
      slug: "header",
      locale: "en",
    });
    await expect(
      projects.create(owner, { ...story, detailPageId: header.id }),
    ).rejects.toMatchObject(unavailable);

    let row = await projects.create(owner, {
      ...story,
      detailPageId: page.id,
    });
    expect(row.draft).toMatchObject({
      status: "recurring",
      detailPageId: page.id,
    });
    row = await projects.change(owner, row.id, "publish", action(row));
    // A draft page never becomes the project's public address.
    let listed = await reader.publicBySlug(row.slug);
    expect(listed?.status).toBe("recurring");
    expect(listed?.href).toBeUndefined();
    expect(JSON.stringify(await reader.publicList())).not.toContain(page.id);
    expect(JSON.stringify(await reader.publicList())).not.toContain(
      'kleeschen"',
    );

    page = await c.cms.publish(owner, pageAction(page));
    listed = await reader.publicBySlug(row.slug);
    expect(listed?.href).toBe("/pages/en/kleeschen");
    expect((await reader.publicList("fr"))[0]?.href).toBe(
      "/pages/en/kleeschen",
    );

    // A published site part written past the service still never resolves.
    header = await c.cms.publish(owner, pageAction(header));
    expect(header.publishedRevisionId).not.toBeNull();
    await c.migrator
      .update(project)
      .set({ published: { ...row.published, detailPageId: header.id } })
      .where(eq(project.id, row.id));
    expect((await reader.publicBySlug(row.slug))?.href).toBeUndefined();
    await c.migrator
      .update(project)
      .set({ published: row.published })
      .where(eq(project.id, row.id));

    await c.cms.archive(owner, pageAction(page));
    expect((await reader.publicBySlug(row.slug))?.href).toBeUndefined();
    // Unrelated edits still save; publication names the archived page.
    row = await projects.change(owner, row.id, "save", {
      expectedVersion: row.version,
      content: { ...row.draft, summary: "Every December since 1990." },
    });
    await expect(
      projects.change(owner, row.id, "publish", action(row)),
    ).rejects.toMatchObject({ code: "PROJECT_DETAIL_PAGE_ARCHIVED" });
    row = await projects.change(owner, row.id, "save", {
      expectedVersion: row.version,
      content: { ...row.draft, detailPageId: null },
    });
    row = await projects.change(owner, row.id, "publish", action(row));
    expect((await reader.publicBySlug(row.slug))?.href).toBeUndefined();
  });

  it("C03 creates a private starter page from the saved project, with its photos, in one transaction", async () => {
    const c = get();
    const { owner } = await c.installedClub();
    const projects = new ProjectService(c.db, c.authorization, c.media);
    const pages = new ProjectPageService(c.db, projects, c.cms);
    const reader = new ProjectReader(c.db);
    const bytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#b0413e" },
    })
      .png()
      .toBuffer();
    const photo = await c.media.upload(owner, {
      filename: "synthetic-visit.png",
      bytes,
      title: "Synthetic visit",
    });
    await expect(
      projects.create(owner, {
        ...story,
        photos: [{ assetId: randomUUID(), alt: "" }],
      }),
    ).rejects.toMatchObject({ code: "MEDIA_SCOPE_INVALID" });
    let row = await projects.create(owner, {
      ...story,
      story: "Children <script>alert(1)</script> & families.\n\nSecond part.",
      photos: [{ assetId: photo.id, alt: "Saint Nicholas waves." }],
      photoLayout: "slider",
    });
    const pageCount = async () =>
      (await c.db.select({ total: count() }).from(cmsContent))[0].total;
    const before = await pageCount();
    const outsider = await c.actor("project-outsider");
    await expect(
      pages.create(outsider, row.id, { expectedVersion: row.version }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      pages.create(owner, row.id, { expectedVersion: row.version + 1 }),
    ).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
    expect(await pageCount()).toBe(before);

    const created = await pages.create(owner, row.id, {
      expectedVersion: row.version,
    });
    row = created.project;
    expect(row.draft.detailPageId).toBe(created.pageId);
    expect(await pageCount()).toBe(before + 1);
    const page = await c.cms.detail(owner, created.pageId, "en");
    expect(page.publishedRevisionId).toBeNull();
    const blocks = page.draft.data.content;
    expect(blocks[0]).toMatchObject({
      type: "Hero",
      props: { title: "Kleeschen", body: story.summary },
    });
    const text = JSON.stringify(blocks);
    expect(text).not.toContain("<script>");
    expect(text).toContain("&lt;script&gt;");
    expect(blocks.find((block) => block.type === "Gallery")).toMatchObject({
      props: {
        layout: "slider",
        items: [{ assetId: photo.id, alt: "Saint Nicholas waves." }],
      },
    });

    // Private photos block publication; public ones are retained as used.
    await expect(
      projects.change(owner, row.id, "publish", action(row)),
    ).rejects.toMatchObject({ code: "MEDIA_NOT_PUBLIC" });
    await c.media.update(owner, {
      id: photo.id,
      title: photo.title,
      alt: "Saint Nicholas waves.",
      caption: photo.caption,
      tags: photo.tags,
      collection: photo.collection,
      visibility: "public",
    });
    row = await projects.change(owner, row.id, "publish", action(row));
    const listed = await reader.publicBySlug(row.slug);
    expect(listed?.photos).toEqual([
      { assetId: photo.id, alt: "Saint Nicholas waves." },
    ]);
    expect(listed?.href).toBeUndefined();
    const usage = await c.db
      .select({ ownerKey: mediaUsage.ownerKey })
      .from(mediaUsage)
      .where(eq(mediaUsage.assetId, photo.id));
    expect(usage.map((item) => item.ownerKey)).toContain(
      `project:${row.id}:published`,
    );
    // A photo made private after publication drops out of the public project.
    await c.migrator
      .update(mediaAsset)
      .set({ visibility: "private" })
      .where(eq(mediaAsset.id, photo.id));
    expect((await reader.publicBySlug(row.slug))?.photos).toEqual([]);
  });

  it("C03 refuses other file types as project images and never links an event's page", async () => {
    const c = get();
    const { owner } = await c.installedClub();
    const projects = new ProjectService(c.db, c.authorization, c.media);
    const reader = new ProjectReader(c.db);
    const bytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#235f6b" },
    })
      .png()
      .toBuffer();
    const file = await c.media.upload(owner, {
      filename: "synthetic-report.png",
      bytes,
      title: "Synthetic report",
    });
    // Stands in for a public PDF in this club's library: owned, but not an image.
    await c.migrator
      .update(mediaAsset)
      .set({
        kind: "document",
        mimeType: "application/pdf",
        width: null,
        height: null,
        visibility: "public",
      })
      .where(eq(mediaAsset.id, file.id));
    const kindInvalid = { code: "MEDIA_KIND_INVALID" };
    const photos = [{ assetId: file.id, alt: "" }];
    await expect(
      projects.create(owner, { ...story, photos }),
    ).rejects.toMatchObject(kindInvalid);
    await expect(
      projects.create(owner, { ...story, coverImageId: file.id }),
    ).rejects.toMatchObject(kindInvalid);
    const data = projectStarterPage({
      ...projectContentSchema.parse(story),
      photos,
    });
    await expect(
      c.db.transaction((tx) =>
        c.cms.createDraft(
          owner,
          { kind: "page", locale: "en", title: "Report", templateId: "blank" },
          tx,
          { data, socialImageId: null },
        ),
      ),
    ).rejects.toMatchObject(kindInvalid);

    const events = new EventService(c.db, c.authorization);
    const modules = new EventModuleService(c.db, events);
    let event = await events.create(owner, {
      title: "Synthetic gala",
      description: "",
      startsAt: "2026-12-05T17:00:00Z",
      endsAt: null,
      timezone: "Europe/Luxembourg",
      venue: "",
      visibility: "public",
      managerUserId: owner.userId,
    });
    event = await modules.change(owner, {
      id: event.id,
      expectedVersion: event.version,
      key: "website",
      operation: "enable",
      confirmed: true,
    });
    let eventPage = await c.cms.create(owner, {
      kind: "page",
      locale: "en",
      title: "Synthetic gala",
      slug: "synthetic-gala",
      event: { id: event.id, moduleKey: "website" },
    });
    eventPage = await c.cms.publish(owner, pageAction(eventPage));
    expect(eventPage.publishedRevisionId).not.toBeNull();
    await expect(
      projects.create(owner, { ...story, detailPageId: eventPage.id }),
    ).rejects.toMatchObject({ code: "PROJECT_DETAIL_PAGE_UNAVAILABLE" });
    // Written past the service, a live event page still never becomes the
    // project's address, so /projects/{slug} does not redirect to it.
    let row = await projects.create(owner, story);
    row = await projects.change(owner, row.id, "publish", action(row));
    await c.migrator
      .update(project)
      .set({ published: { ...row.published, detailPageId: eventPage.id } })
      .where(eq(project.id, row.id));
    const listed = await reader.publicBySlug(row.slug);
    expect(listed?.title).toBe(story.title);
    expect(listed?.href).toBeUndefined();
  });
}
