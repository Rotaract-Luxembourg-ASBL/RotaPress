import { expect, it } from "vitest";
import { membership } from "@schema/club";
import type { CmsService } from "../../src/features/cms";
import type {
  AuthorizationService,
  TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { OrganizationRepository } from "../../src/core/organization/OrganizationRepository";
import type { Database } from "../../src/infrastructure/database/client";
import type { MediaService } from "../../src/features/media/MediaService";
import { CmsRepository } from "../../src/features/cms/CmsRepository";
import { WebsitePreviewService } from "../../src/features/cms/WebsitePreviewService";
import { listQuery } from "../../src/features/cms/news";
import { draftProjects } from "../../src/features/cms/preview_sources";
import { EventService } from "../../src/features/events/EventService";
import { ProjectService } from "../../src/features/projects/ProjectService";

type Context = {
  db: Database;
  cms: CmsService;
  media: MediaService;
  authorization: AuthorizationService;
  actor: (name: string) => Promise<TrustedActor>;
  installedClub: () => Promise<{ owner: TrustedActor }>;
};

/** Draft previews belong to website editors, not to every approved member. */
export function previewAccessChecks(get: () => Context) {
  it("C03 keeps draft website previews and project drafts from an approved event-team member", async () => {
    const { db, cms, media, authorization, actor, installedClub } = get();
    const { owner } = await installedClub();
    const { organizationId } = await authorization.require(owner, "cms.edit");
    const events = new EventService(db, authorization);
    const event = await events.create(owner, {
      title: "Team event",
      description: "Synthetic event",
      startsAt: "2026-12-01T17:00:00Z",
      endsAt: null,
      timezone: "Europe/Luxembourg",
      venue: "Community room",
      visibility: "public",
      managerUserId: owner.userId,
    });
    const teammate = await actor("preview-event-team");
    await db.insert(membership).values({
      organizationId,
      userId: teammate.userId,
      role: "member",
      status: "approved",
    });
    await events.changeEditor(owner, {
      id: event.id,
      expectedVersion: (await events.detail(owner, event.id)).version,
      userId: teammate.userId,
      role: "editor",
      operation: "grant",
      confirmed: true,
    });
    // The assignment is real: the teammate works on the event.
    await expect(events.detail(teammate, event.id)).resolves.toMatchObject({
      id: event.id,
    });
    const page = await cms.create(owner, {
      kind: "page",
      locale: "en",
      title: "Team news",
      slug: "team-news",
    });
    const projects = new ProjectService(db, authorization, media);
    await projects.create(owner, { title: "Team draft project", summary: "" });
    const previews = new WebsitePreviewService(
      cms,
      authorization,
      new OrganizationRepository(db),
      new CmsRepository(db),
    );

    for (const operation of [
      () => previews.website(teammate, { locale: "en", cards: true }),
      () => previews.selected(teammate, { locale: "en", pageId: page.id }),
    ])
      await expect(operation()).rejects.toMatchObject({
        code: "ACCESS_DENIED",
        status: 403,
      });
    expect(await draftProjects(projects, teammate)).toEqual([]);
    // A website editor still gets the same drafts.
    expect(
      (await previews.website(owner, { locale: "en", cards: true })).cards.map(
        (card) => card.title,
      ),
    ).toContain("Team news");
    expect(
      (await draftProjects(projects, owner)).map((item) => item.title),
    ).toEqual(["Team draft project"]);
  });

  it("C03 keeps a preview's language, page and snapshot on Latest news pager links", () => {
    expect(
      listQuery({
        locale: "fr",
        pageId: "a1b2",
        snapshot: "s&1",
        inline: "true",
        page: "2",
        repeated: ["x", "y"],
        missing: undefined,
      }),
    ).toBe("locale=fr&pageId=a1b2&snapshot=s%261&inline=true");
    expect(listQuery({ page: "3" })).toBe("");
  });
}
