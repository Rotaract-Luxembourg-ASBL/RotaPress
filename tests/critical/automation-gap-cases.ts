import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { auditEntry, membership } from "@schema/club";
import { cmsVariant } from "@schema/cms";
import { CmsService } from "../../src/features/cms/CmsService";
import {
  defaultSiteSettings,
  type CmsDetail,
} from "../../src/features/cms/cms_schemas";
import { EventModuleService } from "../../src/features/events/EventModuleService";
import { EventPackageService } from "../../src/features/events/EventPackageService";
import { EventWebsiteService } from "../../src/features/events/EventWebsiteService";
import { RegistrationService } from "../../src/features/events/RegistrationService";
import { FormService } from "../../src/features/forms/FormService";
import { MediaService } from "../../src/features/media/MediaService";
import { MembershipService } from "../../src/features/members/MembershipService";
import { LocalStorageDriver } from "../../src/infrastructure/storage/LocalStorageDriver";
import type { AutomationPrincipal } from "../../src/integrations/automation/AutomationAccess";
import { executeOperation } from "../../src/integrations/automation/catalogue";
import type { AutomationContext } from "../../src/integrations/automation/operation";
import { AutomationRuntime } from "../../src/integrations/automation/receipt_service";
import type { AutomationScope } from "../../src/integrations/automation/scopes";
import {
  EventLumaLinkService,
  LumaAvailabilityService,
} from "../../src/integrations/luma";
import type { eventWebsiteChecks } from "./event-website-cases";

const eventFields = {
  title: "Synthetic gap event",
  description: "Automation gap fixtures only",
  startsAt: "2030-06-12T14:00:00Z",
  endsAt: null,
  timezone: "Europe/Luxembourg",
  venue: "Community room",
  visibility: "public" as const,
};
const version = (page: CmsDetail) => ({
  id: page.id,
  locale: page.locale,
  expectedRevisionId: page.draft.id,
});
const scopeRequired = { code: "AUTOMATION_SCOPE_REQUIRED" };

/** The operations added to close gaps keep every native check and add none of their own power. */
export function automationGapChecks(
  get: Parameters<typeof eventWebsiteChecks>[0],
) {
  describe("C14 automation gaps", () => {
    async function setup() {
      const ctx = get();
      const people = await ctx.club();
      const { db, authorization, events } = ctx;
      const modules = new EventModuleService(db, events);
      const media = new MediaService(
        db,
        authorization,
        new LocalStorageDriver(resolve(".local/test-uploads")),
      );
      const forms = new FormService(db, authorization);
      const cms = new CmsService(
        db,
        authorization,
        media,
        forms,
        events,
        modules,
      );
      const eventWebsite = new EventWebsiteService(
        db,
        authorization,
        events,
        modules,
        cms,
      );
      const registrations = new RegistrationService(
        db,
        authorization,
        new MembershipService(db, authorization, forms),
      );
      const eventPackages = new EventPackageService(
        db,
        authorization,
        events,
        modules,
        registrations,
        new EventLumaLinkService(
          db,
          authorization,
          events,
          modules,
          registrations,
          new LumaAvailabilityService(db, authorization),
        ),
      );
      const event = await events.create(people.owner, {
        ...eventFields,
        managerUserId: people.manager.userId,
      });
      const principal = (
        scopes: AutomationScope[],
        actor = people.owner,
      ): AutomationPrincipal => ({
        actor,
        keyId: "automation-gap-fixture",
        organizationId: people.scope.organizationId,
        scopes,
        sourceOrigins: [],
      });
      // Real domain services and actors; transport dependencies are not used here.
      const run = (
        name: string,
        input: Record<string, unknown>,
        as: AutomationPrincipal,
      ) =>
        executeOperation(
          {
            services: {
              automationRuntime: new AutomationRuntime(db),
              authorization,
              forms,
              cms,
              events,
              eventWebsite,
              eventPackages,
            },
            principal: as,
          } as unknown as AutomationContext,
          name,
          input,
        ) as Promise<Record<string, unknown>>;
      const enableWebsite = async () =>
        modules.change(people.owner, {
          id: event.id,
          expectedVersion: (await events.detail(people.owner, event.id))
            .version,
          key: "website",
          operation: "enable",
          confirmed: true,
        });
      return {
        ...ctx,
        ...people,
        cms,
        forms,
        eventWebsite,
        eventPackages,
        event,
        principal,
        run,
        enableWebsite,
      };
    }

    it("lists an event's team and candidates only with both grants and the holder's own authority", async () => {
      const s = await setup();
      const helper = await s.actor("event-helper");
      await s.db.insert(membership).values({
        userId: helper.userId,
        organizationId: s.scope.organizationId,
        status: "approved",
        role: "member",
      });
      const input = { id: s.event.id };
      for (const scopes of [["events:read"], ["members:read"]] as const)
        await expect(
          s.run("events_team", input, s.principal([...scopes])),
        ).rejects.toMatchObject(scopeRequired);
      const both = s.principal(["events:read", "members:read"]);
      // The event's own manager is an ordinary member: no club-wide member reading.
      await expect(
        s.run("events_team", input, s.principal(both.scopes, s.manager)),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        s.run("events_team", input, {
          ...both,
          organizationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: "AUTOMATION_ORGANIZATION_CHANGED" });
      await expect(
        s.run("events_team", { id: randomUUID() }, both),
      ).rejects.toMatchObject({ status: 404 });

      const team = await s.run("events_team", input, both);
      expect(team.members).toEqual([
        {
          userId: s.manager.userId,
          name: "Synthetic event-manager",
          role: "manager",
          status: "approved",
        },
      ]);
      expect(team.candidates).toEqual(
        expect.arrayContaining([
          { userId: helper.userId, name: "Synthetic event-helper" },
          { userId: s.owner.userId, name: "Synthetic event-owner" },
        ]),
      );
      // Names only: no email address, membership id or role of a candidate.
      expect(JSON.stringify(team)).not.toContain("@example.test");

      // The id it returns is the one the role operation takes.
      const current = await s.events.detail(s.owner, s.event.id);
      await s.run(
        "events_team_set",
        {
          id: s.event.id,
          expectedVersion: current.version,
          userId: helper.userId,
          operation: "grant",
          role: "editor",
          confirmed: true,
          requestId: randomUUID(),
        },
        s.principal(["access:roles"]),
      );
      expect((await s.run("events_team", input, both)).members).toContainEqual({
        userId: helper.userId,
        name: "Synthetic event-helper",
        role: "editor",
        status: "approved",
      });
      // A grant can also name the member by exact email, but never the assistant itself.
      expect(team.addByEmail).toBe(false);
      const grantByEmail = async (email: string) =>
        s.run(
          "events_team_set",
          {
            id: s.event.id,
            expectedVersion: (await s.events.detail(s.owner, s.event.id)).version,
            email,
            operation: "grant",
            role: "registration-manager",
            confirmed: true,
            requestId: randomUUID(),
          },
          s.principal(["access:roles"]),
        );
      await expect(grantByEmail(` ${s.owner.email.toUpperCase()}`)).rejects.toMatchObject({
        code: "AUTOMATION_SELF_ACCESS",
      });
      const registrar = await s.actor("event-registrar");
      await s.db.insert(membership).values({
        userId: registrar.userId,
        organizationId: s.scope.organizationId,
        status: "approved",
        role: "member",
      });
      await grantByEmail(registrar.email.toUpperCase());
      expect((await s.run("events_team", input, both)).members).toContainEqual(
        expect.objectContaining({ userId: registrar.userId, role: "registration-manager" }),
      );

      // Archived events name nobody to add.
      const archived = await s.events.archive(s.owner, {
        id: s.event.id,
        expectedVersion: (await s.events.detail(s.owner, s.event.id)).version,
      });
      expect(archived.archived).toBe(true);
      expect((await s.run("events_team", input, both)).candidates).toEqual([]);
    });

    it("lists booking sources with packages, without their addresses", async () => {
      const s = await setup();
      await s.enableWebsite();
      const source = (
        await s.eventPackages.source(s.owner, s.event.id, {
          label: "Dinner tickets",
          url: "https://luma.com/synthetic-gap-dinner",
        })
      ).sources[0];
      const read = s.principal(["events:read"]);
      const result = await s.run("events_packages", { id: s.event.id }, read);
      expect(result).toEqual({
        items: [],
        sources: [{ id: source.id, label: "Dinner tickets", enabled: true }],
      });
      await expect(
        s.run("events_packages", { id: s.event.id }, s.principal([])),
      ).rejects.toMatchObject(scopeRequired);
    });

    it("takes a published event offline only on an explicit, current, doubly granted request", async () => {
      const s = await setup();
      await s.enableWebsite();
      const page = await s.cms.create(s.owner, {
        kind: "page",
        locale: "en",
        title: "Event website",
        slug: "website",
        event: { id: s.event.id, moduleKey: "website" },
      });
      await s.cms.publish(s.owner, version(page));
      const draft = await s.events.detail(s.owner, s.event.id);
      const grants = s.principal(["events:publish", "events:manage"]);
      const request = (expectedVersion: number) => ({
        id: s.event.id,
        expectedVersion,
        confirmed: true,
        requestId: randomUUID(),
      });
      await expect(
        s.run("events_unpublish", request(draft.version), grants),
      ).rejects.toMatchObject({ code: "AUTOMATION_EVENT_NOT_PUBLISHED" });

      const live = await s.eventWebsite.publication(s.owner, {
        id: s.event.id,
        expectedVersion: draft.version,
        operation: "publish",
        confirmed: true,
        pages: [],
      });
      expect(live.published).toBe(true);
      const input = request(live.version);

      for (const scopes of [["events:publish"], ["events:manage"]] as const)
        await expect(
          s.run("events_unpublish", input, s.principal([...scopes])),
        ).rejects.toMatchObject(scopeRequired);
      for (const confirmed of [undefined, false])
        await expect(
          s.run("events_unpublish", { ...input, confirmed }, grants),
        ).rejects.toThrow();
      // The event's own manager lacks the club-wide authority behind events:manage.
      await expect(
        s.run("events_unpublish", input, s.principal(grants.scopes, s.manager)),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        s.run("events_unpublish", input, {
          ...grants,
          organizationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: "AUTOMATION_ORGANIZATION_CHANGED" });
      await expect(
        s.run("events_unpublish", request(live.version - 1), grants),
      ).rejects.toMatchObject({ code: "EVENT_CONFLICT" });
      expect((await s.events.detail(s.owner, s.event.id)).published).toBe(true);

      const receipt = await s.run("events_unpublish", input, grants);
      expect(receipt).toEqual({
        id: s.event.id,
        version: live.version + 1,
        published: false,
        reviewUrl: `/admin/events/${s.event.id}`,
      });
      const offline = await s.events.detail(s.owner, s.event.id);
      expect(offline.published).toBe(false);
      expect(offline.archived).toBe(false);
      expect(offline.cancelled).toBe(false);
      // The page keeps its own publication; the event decides whether it shows.
      expect(
        (await s.cms.detail(s.owner, page.id, "en")).publishedRevisionId,
      ).not.toBeNull();

      // A repeated request finds its receipt instead of acting twice.
      expect(await s.run("events_unpublish", input, grants)).toEqual(receipt);
      expect((await s.events.detail(s.owner, s.event.id)).version).toBe(
        live.version + 1,
      );
      expect(
        await s.db
          .select()
          .from(auditEntry)
          .where(
            and(
              eq(auditEntry.targetId, s.event.id),
              eq(auditEntry.action, "event.unpublished"),
            ),
          ),
      ).toHaveLength(1);
      await expect(
        s.run("events_unpublish", request(live.version + 1), grants),
      ).rejects.toMatchObject({ code: "AUTOMATION_EVENT_NOT_PUBLISHED" });
    });

    it("unpublishes one language of an ordinary club page under the archive bounds", async () => {
      const s = await setup();
      const grants = s.principal(["website:manage", "website:publish"]);
      const target = (page: CmsDetail) => ({
        ...version(page),
        confirmed: true,
        requestId: randomUUID(),
      });
      const page = await s.cms.create(s.owner, {
        kind: "page",
        locale: "en",
        title: "Sponsors",
        slug: "sponsors",
      });
      await expect(
        s.run("website_unpublish", target(page), grants),
      ).rejects.toMatchObject({ code: "AUTOMATION_PAGE_NOT_PUBLISHED" });
      await s.cms.publish(s.owner, version(page));
      const french = await s.cms.addLocale(s.owner, {
        id: page.id,
        locale: "fr",
        title: "Sponsors",
        slug: "sponsors-fr",
      });
      await s.cms.publish(s.owner, version(french));
      const input = target(page);

      for (const scopes of [["website:manage"], ["website:publish"]] as const)
        await expect(
          s.run("website_unpublish", input, s.principal([...scopes])),
        ).rejects.toMatchObject(scopeRequired);
      for (const confirmed of [undefined, false])
        await expect(
          s.run("website_unpublish", { ...input, confirmed }, grants),
        ).rejects.toThrow();
      await expect(
        s.run("website_unpublish", input, {
          ...grants,
          organizationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: "AUTOMATION_ORGANIZATION_CHANGED" });
      await expect(
        s.run("website_unpublish", { ...input, id: randomUUID() }, grants),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        s.run(
          "website_unpublish",
          { ...input, expectedRevisionId: randomUUID() },
          grants,
        ),
      ).rejects.toMatchObject({ code: "REVISION_CONFLICT" });

      // A menu entry blocks it while it is saved, and while it is still published.
      let site = await s.cms.getSite(s.owner, "en");
      site = await s.cms.saveSite(s.owner, {
        locale: "en",
        expectedVersion: site.version,
        settings: {
          ...defaultSiteSettings,
          navigation: [{ pageId: page.id, label: "Sponsors" }],
        },
      });
      const inUse = { code: "AUTOMATION_UNPUBLISH_PAGE_IN_USE" };
      await expect(
        s.run("website_unpublish", input, grants),
      ).rejects.toMatchObject(inUse);
      site = await s.cms.publishSite(s.owner, {
        locale: "en",
        expectedVersion: site.version,
      });
      site = await s.cms.saveSite(s.owner, {
        locale: "en",
        expectedVersion: site.version,
        settings: defaultSiteSettings,
      });
      await expect(
        s.run("website_unpublish", input, grants),
      ).rejects.toMatchObject(inUse);
      await s.cms.publishSite(s.owner, {
        locale: "en",
        expectedVersion: site.version,
      });
      expect(await s.cms.publicPage("en", "sponsors")).not.toBeNull();

      const result = await s.run("website_unpublish", input, grants);
      expect(result).toMatchObject({
        id: page.id,
        locale: "en",
        archived: false,
        publishedRevisionId: null,
      });
      expect((result.draft as { id: string }).id).toBe(page.draft.id);
      expect(await s.cms.publicPage("en", "sponsors")).toBeNull();
      expect(await s.cms.publicPage("fr", "sponsors-fr")).not.toBeNull();
      expect(await s.run("website_unpublish", input, grants)).toEqual(result);
      expect(
        await s.db
          .select()
          .from(auditEntry)
          .where(
            and(
              eq(auditEntry.targetId, page.id),
              eq(auditEntry.action, "cms.unpublished"),
            ),
          ),
      ).toHaveLength(1);
      await expect(
        s.run("website_unpublish", target(page), grants),
      ).rejects.toMatchObject({ code: "AUTOMATION_PAGE_NOT_PUBLISHED" });
      // Publishing puts it back.
      await s.cms.publish(s.owner, version(page));
      expect(await s.cms.publicPage("en", "sponsors")).not.toBeNull();

      // A holder whose role no longer backs the grants is refused.
      await s.db
        .update(membership)
        .set({ role: "member" })
        .where(eq(membership.userId, s.owner.userId));
      await expect(
        s.run("website_unpublish", target(page), grants),
      ).rejects.toMatchObject({ status: 403 });
      expect(await s.cms.publicPage("en", "sponsors")).not.toBeNull();
    });

    it("never unpublishes the homepage, shared parts or an event's page", async () => {
      const s = await setup();
      const grants = s.principal(["website:manage", "website:publish"]);
      const attempt = (page: CmsDetail) =>
        s.run(
          "website_unpublish",
          { ...version(page), confirmed: true, requestId: randomUUID() },
          grants,
        );
      const home = await s.cms.create(s.owner, {
        kind: "page",
        locale: "en",
        title: "Home",
        slug: "home",
      });
      await s.cms.publish(s.owner, version(home));
      await expect(attempt(home)).rejects.toMatchObject({
        code: "AUTOMATION_UNPUBLISH_PAGE_IN_USE",
      });
      expect((await s.cms.publicHome("en")).page?.id).toBe(home.id);

      const pageOnly = { code: "AUTOMATION_UNPUBLISH_PAGE_ONLY" };
      // A variant left with no saved draft is refused, not waved past the rules.
      const withoutDraft = (part: CmsDetail) =>
        s.db
          .update(cmsVariant)
          .set({ draftRevisionId: null })
          .where(
            and(
              eq(cmsVariant.contentId, part.id),
              eq(cmsVariant.locale, part.locale),
            ),
          );
      // Still published afterwards, read without the CMS (it needs a draft).
      const stillPublished = async (part: CmsDetail) => {
        const [row] = await s.db
          .select({ published: cmsVariant.publishedRevisionId })
          .from(cmsVariant)
          .where(
            and(
              eq(cmsVariant.contentId, part.id),
              eq(cmsVariant.locale, part.locale),
            ),
          );
        expect(row?.published).toBeTruthy();
      };
      const ordinary = await s.cms.create(s.owner, {
        kind: "page",
        locale: "en",
        title: "Ordinary",
        slug: "ordinary",
      });
      await s.cms.publish(s.owner, version(ordinary));
      await withoutDraft(ordinary);
      await expect(attempt(ordinary)).rejects.toMatchObject({
        code: "AUTOMATION_UNPUBLISH_NO_DRAFT",
      });
      await stillPublished(ordinary);
      for (const kind of ["section", "header", "footer"] as const) {
        const part = await s.cms.create(s.owner, {
          kind,
          locale: "en",
          title: kind,
          slug: kind,
        });
        await s.cms.publish(s.owner, version(part));
        await expect(attempt(part)).rejects.toMatchObject(pageOnly);
        expect(
          (await s.cms.detail(s.owner, part.id, "en")).publishedRevisionId,
        ).not.toBeNull();
        await withoutDraft(part);
        await expect(attempt(part)).rejects.toMatchObject(pageOnly);
        await stillPublished(part);
      }
      await s.enableWebsite();
      const eventPage = await s.cms.create(s.owner, {
        kind: "page",
        locale: "en",
        title: "Event page",
        slug: "event-page",
        event: { id: s.event.id, moduleKey: "website" },
      });
      await s.cms.publish(s.owner, version(eventPage));
      await expect(attempt(eventPage)).rejects.toMatchObject(pageOnly);
      expect(
        (await s.cms.detail(s.owner, eventPage.id, "en")).publishedRevisionId,
      ).not.toBeNull();
      await withoutDraft(eventPage);
      await expect(attempt(eventPage)).rejects.toMatchObject(pageOnly);
      await stillPublished(eventPage);
    });

    it("copies a form's draft once per request and never its publication or answers", async () => {
      const s = await setup();
      const source = await s.forms.create(s.owner, {
        kind: "contact",
        title: "Contact our club",
      });
      const published = await s.forms.publish(s.owner, source.id, {
        expectedRevision: source.draftRevision,
      });
      expect(published.publishedVersionId).not.toBeNull();
      const grants = s.principal(["forms:write", "forms:read"]);
      const input = {
        id: source.id,
        expectedRevision: published.draftRevision,
        requestId: randomUUID(),
      };
      // Writing alone must not become a way to read a form.
      for (const scopes of [["forms:write"], ["forms:read"]] as const)
        await expect(
          s.run("forms_duplicate", input, s.principal([...scopes])),
        ).rejects.toMatchObject(scopeRequired);
      await expect(
        s.run("forms_duplicate", input, {
          ...grants,
          organizationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: "AUTOMATION_ORGANIZATION_CHANGED" });
      await expect(
        s.run("forms_duplicate", { ...input, id: randomUUID() }, grants),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        s.run(
          "forms_duplicate",
          { ...input, expectedRevision: published.draftRevision + 1 },
          grants,
        ),
      ).rejects.toMatchObject({ status: 409 });
      const count = async () =>
        (
          await s.forms.collection.list(s.owner, {
            pageSize: 50,
            offset: 0,
            status: "all",
          })
        ).total;
      const before = await count();

      const copy = await s.run("forms_duplicate", input, grants);
      expect(copy).toMatchObject({
        kind: "contact",
        archived: false,
        publishedVersionId: null,
      });
      expect(copy.id).not.toBe(source.id);
      expect((copy.draft as { title: string }).title).toBe(
        "Contact our club (copy)",
      );
      expect(await s.run("forms_duplicate", input, grants)).toEqual(copy);
      expect(await count()).toBe(before + 1);
      expect(
        (await s.forms.detail(s.owner, source.id)).publishedVersionId,
      ).toBe(published.publishedVersionId);
    });
  });
}
