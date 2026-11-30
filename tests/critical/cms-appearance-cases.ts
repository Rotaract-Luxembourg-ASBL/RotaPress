import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { membership } from "@schema/club";
import { cmsContent, cmsRevision, cmsVariant } from "@schema/cms";
import { clubEvent, eventManager } from "@schema/events";
import {
  form,
  formNotification,
  formSubmission,
  formVersion,
} from "@schema/forms";
import { mediaAsset, mediaUsage } from "@schema/media";
import type { Database } from "../../src/infrastructure/database/client";
import {
  AuthorizationService,
  type StaffAccess,
  type TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import type { CmsService } from "../../src/features/cms";
import type { MediaService } from "../../src/features/media";
import { EventService } from "../../src/features/events";
import { defaultSiteSettings } from "../../src/features/cms/cms_schemas";
import {
  copyPageTemplate,
  starterPages,
} from "../../src/features/cms/page_templates";

// Shares C03's guarded database lifecycle and real service fixtures.
export function appearanceChecks(
  context: () => {
    db: Database;
    cms: CmsService;
    media: MediaService;
    migrator: Database;
    actor: (name: string) => Promise<TrustedActor>;
    installedClub: () => Promise<{ owner: TrustedActor; scope: StaffAccess }>;
  },
) {
  describe("C03 theme boundaries and copy-only templates", () => {
    it("activates and restores appearance without changing content, navigation, media or event authority", async () => {
      const { db, cms, media, migrator, installedClub, actor } = context();
      const { owner, scope } = await installedClub();
      const member = await actor("theme-member");
      await db
        .insert(membership)
        .values({
          organizationId: scope.organizationId,
          userId: member.userId,
          role: "member",
          status: "approved",
        });
      const page = await cms.create(owner, {
        kind: "page",
        title: "Theme home",
        slug: "home",
        locale: "en",
        templateId: "home",
      });
      await cms.publish(owner, {
        id: page.id,
        locale: "en",
        expectedRevisionId: page.draft.id,
      });
      const privateImage = await media.upload(owner, {
        filename: "synthetic-theme.png",
        title: "Synthetic private theme fixture",
        bytes: await sharp({
          create: { width: 4, height: 4, channels: 3, background: "#345678" },
        })
          .png()
          .toBuffer(),
      });
      const events = new EventService(db, new AuthorizationService(db));
      await events.create(owner, {
        title: "Synthetic protected event",
        description: "Private planning",
        startsAt: "2026-12-01T12:00:00Z",
        endsAt: null,
        timezone: "Europe/Paris",
        venue: "Synthetic venue",
        visibility: "private",
        managerUserId: member.userId,
      });
      // A legacy settings object has no theme ID; parsing keeps its font and accent.
      const { themeId: _themeId, ...legacy } = defaultSiteSettings;
      void _themeId;
      let site = await cms.saveSite(owner, {
        locale: "en",
        expectedVersion: 0,
        settings: {
          ...legacy,
          font: "serif",
          accentColor: "#365678",
          homePageId: page.id,
          navigation: [{ pageId: page.id, label: "Live home" }],
          footerText: "Live footer",
        },
      });
      site = await cms.publishSite(owner, {
        locale: "en",
        expectedVersion: site.version,
      });
      const publicBefore = await cms.publicSite("en");
      expect(publicBefore).toMatchObject({
        themeId: "default",
        font: "serif",
        accentColor: "#365678",
      });
      const preserved = async () => {
        // Every stored row, serialized and sorted so the snapshot ignores read order.
        const rows = (list: unknown[]) =>
          list.map((row) => JSON.stringify(row)).sort();
        return {
          cms_content: rows(await migrator.select().from(cmsContent)),
          cms_variant: rows(await migrator.select().from(cmsVariant)),
          cms_revision: rows(await migrator.select().from(cmsRevision)),
          membership: rows(await migrator.select().from(membership)),
          media_asset: rows(await migrator.select().from(mediaAsset)),
          media_usage: rows(await migrator.select().from(mediaUsage)),
          event: rows(await migrator.select().from(clubEvent)),
          event_manager: rows(await migrator.select().from(eventManager)),
          form: rows(await migrator.select().from(form)),
          form_version: rows(await migrator.select().from(formVersion)),
          form_submission: rows(await migrator.select().from(formSubmission)),
          form_notification: rows(await migrator.select().from(formNotification)),
        };
      };
      const before = await preserved();
      site = await cms.saveSite(owner, {
        locale: "en",
        expectedVersion: site.version,
        settings: {
          ...site.draft,
          themeId: "minimal",
          navigation: [],
          footerText: "Unpublished footer",
        },
      });
      await expect(cms.previewSite(member, "en")).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(
        cms.activateAppearance(member, {
          locale: "en",
          expectedVersion: site.version,
        }),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      expect(await cms.publicSite("en")).toEqual(publicBefore);
      expect(await cms.previewSite(owner, "en")).toEqual({
        ...publicBefore,
        themeId: "minimal",
      });
      const version = site.version;
      const competing = await Promise.allSettled(
        ["minimal", "minimal"].map(() =>
          cms.activateAppearance(owner, {
            locale: "en",
            expectedVersion: version,
          }),
        ),
      );
      expect(
        competing.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      expect(
        competing.find((result) => result.status === "rejected"),
      ).toMatchObject({ reason: { code: "REVISION_CONFLICT" } });
      site = await cms.getSite(owner, "en");
      expect(await cms.publicSite("en")).toEqual({
        ...publicBefore,
        themeId: "minimal",
      });
      expect(site.draft.navigation).toEqual([]);
      expect(site.draft.footerText).toBe("Unpublished footer");
      expect(await preserved()).toEqual(before);
      await expect(media.read(null, privateImage.id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        cms.restoreAppearance(member, {
          locale: "en",
          expectedVersion: site.version,
        }),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      site = await cms.restoreAppearance(owner, {
        locale: "en",
        expectedVersion: site.version,
      });
      expect((await cms.publicSite("en")).themeId).toBe("minimal");
      expect(site.draft).toMatchObject({
        themeId: "default",
        footerText: "Unpublished footer",
        navigation: [],
      });
      await cms.activateAppearance(owner, {
        locale: "en",
        expectedVersion: site.version,
      });
      expect(await cms.publicSite("en")).toEqual(publicBefore);
      expect(await preserved()).toEqual(before);
      await db
        .update(membership)
        .set({ status: "suspended" })
        .where(eq(membership.userId, owner.userId));
      await expect(cms.previewSite(owner, "en")).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    });

    it("copies templates once and refuses incompatible content or hidden feature input without discarding data", async () => {
      const { cms, migrator, installedClub } = context();
      const { owner } = await installedClub();
      const page = await cms.create(owner, {
        kind: "page",
        title: "Editable copy",
        slug: "copy",
        locale: "en",
        templateId: "about",
      });
      const another = copyPageTemplate("about");
      expect(another.content[0].props.id).not.toBe(
        page.draft.data.content[0].props.id,
      );
      const template = starterPages.find((item) => item.slug === "about")!;
      const originalHeading = template.heading;
      try {
        template.heading = "A later template release";
        expect((await cms.detail(owner, page.id, "en")).draft).toEqual(
          page.draft,
        );
        expect(copyPageTemplate("about").content[0].props).toHaveProperty(
          "title",
          template.heading,
        );
      } finally {
        template.heading = originalHeading;
      }
      expect(await cms.publicPage("en", "copy")).toBeNull();
      await expect(
        cms.create(owner, {
          kind: "page",
          title: "Invalid",
          slug: "invalid",
          locale: "en",
          templateId: "unknown",
        }),
      ).rejects.toThrow();
      let site = await cms.saveSite(owner, {
        locale: "en",
        expectedVersion: 0,
        settings: defaultSiteSettings,
      });
      await expect(
        cms.saveSite(owner, {
          locale: "en",
          expectedVersion: site.version,
          settings: { ...site.draft, eventFeatures: ["registration"] },
        }),
      ).rejects.toThrow();
      site = await cms.saveSite(owner, {
        locale: "en",
        expectedVersion: site.version,
        settings: { ...site.draft, themeId: "minimal" },
      });
      const incompatible = {
        ...page.draft.data,
        content: [
          { type: "FutureBlock", props: { id: "keep-me", version: 99 } },
        ],
      };
      await migrator
        .update(cmsRevision)
        .set({ data: incompatible })
        .where(eq(cmsRevision.id, page.draft.id));
      const before = await cms.getSite(owner, "en");
      for (const operation of [
        () =>
          cms.activateAppearance(owner, {
            locale: "en",
            expectedVersion: site.version,
          }),
        () =>
          cms.publishSite(owner, {
            locale: "en",
            expectedVersion: site.version,
          }),
        () => cms.previewSite(owner, "en"),
      ]) {
        await expect(operation()).rejects.toMatchObject({
          code: "THEME_CONTENT_UNSUPPORTED",
        });
      }
      expect(await cms.getSite(owner, "en")).toEqual(before);
      const [stored] = await migrator
        .select({ data: cmsRevision.data })
        .from(cmsRevision)
        .where(eq(cmsRevision.id, page.draft.id));
      expect(stored?.data).toEqual(incompatible);
    });
  });
}
