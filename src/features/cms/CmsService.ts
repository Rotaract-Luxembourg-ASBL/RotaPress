import "server-only";
import { AlbumReader } from "../media/AlbumReader";
import { contentAlbums } from "./cms_albums";
import { contentAssetKinds } from "./cms_asset_kinds";
import { detachPageChildren } from "./cms_hierarchy";
import { eq } from "drizzle-orm";
import { insertReturning } from "@engine";
import { z } from "zod";
import { cmsContent, cmsSite, cmsVariant } from "@schema/cms";
import type { Database } from "../../infrastructure/database/client";
import {
  AuthorizationService,
  DomainError,
  type DatabaseExecutor,
  type Transaction,
  type TrustedActor,
} from "../../core/authorization/AuthorizationService";
import { AuditRepository } from "../../core/audit/AuditRepository";
import { MediaService } from "../media";
import { CmsDraftService } from "./CmsDraftService";
import { CmsWorkspaceService } from "./CmsWorkspaceService";
import { CmsCheckpointService } from "./CmsCheckpointService";
import { CmsRevisionWriter } from "./CmsRevisionWriter";
import { CmsRepository } from "./CmsRepository";
import { CmsScopePolicy } from "./CmsScopePolicy";
import { EventService } from "../events/EventService";
import { EventModuleService } from "../events/EventModuleService";
import { CmsSiteService } from "./CmsSiteService";
import { CmsReferencePolicy } from "./CmsReferencePolicy";
import { CmsCreationService, type CmsPrefill } from "./CmsCreationService";
import { CmsPublicReader } from "./CmsPublicReader";
import { CmsEventParticipationReader } from "./CmsEventParticipationReader";
import { FormService } from "../forms/FormService";
import {
  isSitePart,
  siteSettingsSchema,
  type CmsDetail,
  type CmsLocale,
  type PublicPage,
} from "./cms_schemas";
import { contentAssets, revisionDto } from "./cms_validation";

import {
  variantInput,
  expectedInput,
  createInput,
  saveInput,
  duplicateInput,
  restoreInput,
  revisionReadInput,
  revisionListInput,
} from "./cms_commands";
type Variant = typeof cmsVariant.$inferSelect;

export class CmsService {
  private readonly repository: CmsRepository;
  private readonly revisions: CmsRevisionWriter;
  readonly drafts: CmsDraftService;
  readonly workspace: CmsWorkspaceService;
  readonly checkpoints: CmsCheckpointService;
  private readonly site: CmsSiteService;
  private readonly references: CmsReferencePolicy;
  private readonly publicReader: CmsPublicReader;
  private readonly scope: CmsScopePolicy;
  private readonly audit = new AuditRepository();

  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly media: MediaService,
    forms: FormService,
    private readonly events = new EventService(db, authorization),
    modules = new EventModuleService(db, events),
  ) {
    this.repository = new CmsRepository(db);
    this.revisions = new CmsRevisionWriter(media, db);
    this.site = new CmsSiteService(db, authorization, this.repository, media);
    this.references = new CmsReferencePolicy(db, this.repository, forms);
    this.publicReader = new CmsPublicReader(db, this.repository, media);
    this.scope = new CmsScopePolicy(
      db,
      authorization,
      this.repository,
      events,
      modules,
      media,
    );
    this.drafts = new CmsDraftService(
      this.repository,
      this.scope,
      this.references,
      this.revisions,
      media,
    );
    this.workspace = new CmsWorkspaceService(db, authorization, this);
    this.checkpoints = new CmsCheckpointService(
      db,
      this.scope,
      this.drafts,
      media,
    );
  }

  async list(actor: TrustedActor) {
    const { organizationId } = await this.authorization.require(
      actor,
      "cms.edit",
    );
    return this.repository.list(organizationId);
  }

  async detail(
    actor: TrustedActor,
    rawId: unknown,
    rawLocale: unknown,
    executor: DatabaseExecutor = this.db,
  ): Promise<CmsDetail> {
    const { id, locale } = variantInput.parse({ id: rawId, locale: rawLocale });
    const { organizationId } = await this.scope.read(actor, id, executor);
    const { content, variant, revision } = await this.load(
      organizationId,
      id,
      locale,
      executor,
    );
    return {
      id,
      kind: content.kind,
      event: await this.scope.context(actor, content, executor),
      locale,
      draft: revisionDto(revision, content.kind),
      publishedRevisionId: variant.publishedRevisionId,
      archived: content.archivedAt !== null,
      revisions: (await this.repository.revisions(variant.id, executor))
        .revisions,
      affectedPages:
        content.kind !== "page"
          ? await this.references.affectedPages(
              organizationId,
              id,
              locale,
              executor,
              content.kind,
            )
          : [],
    };
  }

  async revisionHistory(actor: TrustedActor, input: unknown) {
    const parsed = revisionListInput.parse(input);
    return this.db.transaction(
      async (tx) => {
        const { organizationId } = await this.scope.read(actor, parsed.id, tx);
        const { variant } = await this.load(
          organizationId,
          parsed.id,
          parsed.locale,
          tx,
        );
        return this.repository.revisions(
          variant.id,
          tx,
          parsed.page,
          parsed.pageSize,
        );
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async create(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = createInput.parse(input);
    const id = await this.db.transaction((tx) =>
      this.createDraft(actor, parsed, tx),
    );
    return this.detail(actor, id, parsed.locale);
  }

  /** Retained content is scoped to its exact page and language; authors stay private. */
  async revision(
    actor: TrustedActor,
    input: unknown,
    executor: DatabaseExecutor = this.db,
  ) {
    const parsed = revisionReadInput.parse(input);
    const { organizationId } = await this.scope.read(
      actor,
      parsed.id,
      executor,
    );
    const { content, variant } = await this.load(
      organizationId,
      parsed.id,
      parsed.locale,
      executor,
    );
    const revision = await this.repository.revision(
      variant.id,
      parsed.revisionId,
      executor,
    );
    if (!revision) this.notFound();
    return {
      id: content.id,
      kind: content.kind,
      locale: parsed.locale,
      archived: content.archivedAt !== null,
      eventOwned: content.eventId !== null,
      draftRevisionId: variant.draftRevisionId!,
      publishedRevisionId: variant.publishedRevisionId,
      revision: revisionDto(revision, content.kind),
    };
  }

  createDraft(
    actor: TrustedActor,
    input: unknown,
    tx: Transaction,
    prefill?: CmsPrefill,
  ) {
    return new CmsCreationService(
      this.authorization,
      this.repository,
      this.scope,
      this.revisions,
    ).create(actor, input, tx, prefill);
  }

  requireMutation(
    actor: TrustedActor,
    id: string,
    capability: "cms.edit" | "cms.publish",
    tx: Transaction,
  ) {
    return this.scope.lock(actor, id, capability, tx);
  }

  async addLocale(
    actor: TrustedActor,
    input: unknown,
    executor?: Transaction,
  ): Promise<CmsDetail> {
    const parsed = duplicateInput.parse(input);
    const apply = (tx: Transaction) =>
      new CmsCreationService(
        this.authorization,
        this.repository,
        this.scope,
        this.revisions,
      ).addLocale(actor, parsed, tx);
    if (executor) await apply(executor);
    else await this.db.transaction(apply);
    return this.detail(actor, parsed.id, parsed.locale, executor);
  }

  async save(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = saveInput.parse(input);
    await this.db.transaction((tx) => this.drafts.save(actor, parsed, tx));
    return this.detail(actor, parsed.id, parsed.locale);
  }

  async publish(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = expectedInput.parse(input);
    await this.db.transaction((tx) => this.publishRevision(actor, parsed, tx));
    return this.detail(actor, parsed.id, parsed.locale);
  }

  /** Shared by immediate publication and its durable job's atomic transaction. */
  async publishRevision(
    actor: TrustedActor,
    input: unknown,
    tx: Transaction,
  ): Promise<void> {
    const parsed = expectedInput.parse(input);
    const { organizationId } = await this.scope.lock(
      actor,
      parsed.id,
      "cms.publish",
      tx,
    );
    const { content, variant, revision } = await this.load(
      organizationId,
      parsed.id,
      parsed.locale,
      tx,
    );
    this.editable(content.archivedAt, variant, parsed.expectedRevisionId);
    const draft = revisionDto(revision, content.kind);
    await this.scope.validate(content, draft.data, draft.socialImageId, tx);
    await this.scope.validatePublication(content, draft.data, tx);
    await this.references.validateReferences(
      organizationId,
      draft.data,
      parsed.locale,
      true,
      tx,
      content.eventId,
    );
    const assets = contentAssets(draft.data, draft.socialImageId);
    await this.media.assertAssetKinds(
      organizationId,
      contentAssetKinds(draft.data, draft.socialImageId),
      tx,
    );
    await this.media.assertPublicAssets(organizationId, assets, tx);
    if (content.kind === "page" && !content.eventId) {
      const live = await this.repository.published(
        organizationId,
        parsed.locale,
        tx,
      );
      if (
        live.some(
          (row) =>
            row.kind === "page" &&
            row.id !== parsed.id &&
            row.revision.slug === draft.slug,
        )
      ) {
        throw new DomainError(
          "SLUG_IN_USE",
          "Another published page already uses this slug in this language.",
          409,
        );
      }
    }
    await tx
      .update(cmsVariant)
      .set({
        publishedRevisionId: revision.id,
        publicationVersion: variant.publicationVersion + 1,
        firstPublishedAt: variant.firstPublishedAt ?? new Date(),
        publishedSlug:
          content.kind === "page" && !content.eventId ? draft.slug : null,
        homeEverPublished:
          variant.homeEverPublished ||
          (content.kind === "page" &&
            !content.eventId &&
            draft.slug === "home"),
      })
      .where(eq(cmsVariant.id, variant.id));
    await this.media.replaceUsage(
      `cms:${variant.id}`,
      organizationId,
      assets,
      tx,
      true,
    );
    await this.record(tx, actor, organizationId, "cms.published", parsed.id);
    await new AlbumReader(this.db).replaceUsage(
      `cms:${variant.id}`,
      organizationId,
      contentAlbums(draft.data),
      tx,
      true,
    );
  }

  async unpublish(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = expectedInput.parse(input);
    await this.db.transaction((tx) =>
      this.unpublishRevision(actor, parsed, tx),
    );
    return this.detail(actor, parsed.id, parsed.locale);
  }

  async unpublishRevision(
    actor: TrustedActor,
    input: unknown,
    tx: Transaction,
  ) {
    const parsed = expectedInput.parse(input);
    const { organizationId } = await this.scope.lock(
      actor,
      parsed.id,
      "cms.publish",
      tx,
    );
    const { content, variant } = await this.load(
      organizationId,
      parsed.id,
      parsed.locale,
      tx,
    );
    this.editable(content.archivedAt, variant, parsed.expectedRevisionId);
    await this.references.requireUnusedSection(
      organizationId,
      content,
      parsed.locale,
      tx,
    );
    await tx
      .update(cmsVariant)
      .set({
        publishedRevisionId: null,
        publishedSlug: null,
        publicationVersion: variant.publicationVersion + 1,
      })
      .where(eq(cmsVariant.id, variant.id));
    await this.media.replaceUsage(
      `cms:${variant.id}`,
      organizationId,
      [],
      tx,
      true,
    );
    await new AlbumReader(this.db).replaceUsage(
      `cms:${variant.id}`,
      organizationId,
      [],
      tx,
      true,
    );
    await this.record(tx, actor, organizationId, "cms.unpublished", parsed.id);
  }

  async archive(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = expectedInput.parse(input);
    await this.db.transaction((tx) => this.archiveContent(actor, parsed, tx));
    return this.detail(actor, parsed.id, parsed.locale);
  }

  /** Bounded delegated cleanup; the caller's organization lock shares this transaction. */
  async archiveClubPage(actor: TrustedActor, input: unknown, tx: Transaction) {
    await this.archiveContent(actor, expectedInput.parse(input), tx, true);
  }

  async archiveContent(
    actor: TrustedActor,
    parsed: z.infer<typeof expectedInput>,
    tx: Transaction,
    clubPageOnly = false,
  ) {
    const { organizationId } = await this.scope.lock(
      actor,
      parsed.id,
      "cms.publish",
      tx,
    );
    const { content, variant, revision } = await this.load(
      organizationId,
      parsed.id,
      parsed.locale,
      tx,
    );
    this.editable(content.archivedAt, variant, parsed.expectedRevisionId);
    const variants = await this.repository.variants(
      organizationId,
      parsed.id,
      tx,
    );
    if (clubPageOnly) {
      if (content.kind !== "page" || content.eventId)
        throw new DomainError(
          "AUTOMATION_ARCHIVE_PAGE_ONLY",
          "Only ordinary club pages can be archived by automation.",
          422,
        );
      if (variants.length !== 1)
        throw new DomainError(
          "AUTOMATION_ARCHIVE_MULTILINGUAL",
          "This page has several languages. Review its removal in Website administration.",
          409,
        );
      const sites = await tx
        .select()
        .from(cmsSite)
        .where(eq(cmsSite.organizationId, organizationId));
      const references = sites
        .flatMap((site) => [site.draft, site.published])
        .filter((settings) => settings !== null)
        .map((settings) => siteSettingsSchema.parse(settings));
      const site = sites.find((item) => item.locale === parsed.locale);
      const published = variant.publishedRevisionId
        ? await this.repository.revision(
            variant.id,
            variant.publishedRevisionId,
            tx,
          )
        : null;
      const draftHome =
        !site || !siteSettingsSchema.parse(site.draft).homePageId;
      const publishedHome =
        !site?.published ||
        !siteSettingsSchema.parse(site.published).homePageId;
      if (
        references.some(
          (settings) =>
            settings.homePageId === parsed.id ||
            settings.eventsPageId === parsed.id ||
            settings.navigation.some(
              (item) => "pageId" in item && item.pageId === parsed.id,
            ),
        ) ||
        (draftHome && revision.slug === "home") ||
        (publishedHome && published?.slug === "home")
      )
        throw new DomainError(
          "AUTOMATION_ARCHIVE_PAGE_IN_USE",
          "Remove this page from draft and published homepage, menu and Events selections before archiving it.",
          409,
        );
    }
    for (const item of variants) {
      await this.references.requireUnusedSection(
        organizationId,
        content,
        item.locale,
        tx,
      );
      await tx
        .update(cmsVariant)
        .set({ publishedRevisionId: null, publishedSlug: null })
        .where(eq(cmsVariant.id, item.id));
      await this.media.replaceUsage(
        `cms:${item.id}`,
        organizationId,
        [],
        tx,
        true,
      );
      await new AlbumReader(this.db).replaceUsage(
        `cms:${item.id}`,
        organizationId,
        [],
        tx,
        true,
      );
    }
    await tx
      .update(cmsContent)
      .set({ archivedAt: new Date() })
      .where(eq(cmsContent.id, parsed.id));
    await detachPageChildren(tx, organizationId, parsed.id);
    await this.record(tx, actor, organizationId, "cms.archived", parsed.id);
  }

  async restore(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = restoreInput.parse(input);
    await this.db.transaction((tx) => this.drafts.restore(actor, parsed, tx));
    return this.detail(actor, parsed.id, parsed.locale);
  }

  async duplicate(actor: TrustedActor, input: unknown): Promise<CmsDetail> {
    const parsed = duplicateInput.parse(input);
    const id = await this.db.transaction(async (tx) => {
      const { organizationId } = await this.scope.lock(
        actor,
        parsed.id,
        "cms.edit",
        tx,
      );
      const { content, revision } = await this.load(
        organizationId,
        parsed.id,
        parsed.locale,
        tx,
      );
      if (isSitePart(content.kind) || content.eventId)
        throw new DomainError(
          "SITE_PART_SINGLETON",
          "Edit or restore this shared or event page instead of duplicating it.",
          422,
        );
      const draft = revisionDto(revision, content.kind);
      await this.references.validateReferences(
        organizationId,
        draft.data,
        parsed.locale,
        false,
        tx,
      );
      await this.media.assertOwnedAssets(
        organizationId,
        contentAssets(draft.data, draft.socialImageId),
        tx,
      );
      const [copy] = await insertReturning(tx, cmsContent, {
        organizationId,
        kind: content.kind,
      });
      await this.revisions.createVariant(
        tx,
        actor,
        organizationId,
        copy.id,
        parsed.locale,
        { ...draft, title: parsed.title, slug: parsed.slug },
      );
      await this.record(tx, actor, organizationId, "cms.duplicated", copy.id);
      return copy.id;
    });
    return this.detail(actor, id, parsed.locale);
  }

  async preview(
    actor: TrustedActor,
    rawId: unknown,
    rawLocale: unknown,
  ): Promise<PublicPage> {
    const { id, locale } = variantInput.parse({ id: rawId, locale: rawLocale });
    const { organizationId } = await this.scope.read(actor, id);
    const { content, revision } = await this.load(organizationId, id, locale);
    return this.publicReader.project(
      organizationId,
      id,
      locale,
      revision,
      content.kind,
      false,
    );
  }

  publicPage(locale: unknown, slug: unknown) {
    return this.publicReader.publicPage(locale, slug);
  }
  async eventPages(
    actor: TrustedActor,
    id: string,
    executor: DatabaseExecutor = this.db,
  ) {
    await this.events.detail(actor, id, executor);
    const scope = await this.authorization.approved(actor, executor);
    return this.repository.list(scope.organizationId, executor, id);
  }

  /** Scoped staff can read placement without receiving page drafts or editor privileges. */
  async eventParticipation(
    actor: TrustedActor,
    id: string,
    executor: DatabaseExecutor = this.db,
  ) {
    await this.events.detail(actor, id, executor);
    const { organizationId } = await this.authorization.approved(
      actor,
      executor,
    );
    return new CmsEventParticipationReader(
      this.repository,
      this.publicReader,
    ).read(organizationId, id, executor);
  }

  /** Only the event publication reader exposes these projections after visibility/module checks. */
  async publishedEventPages(
    organizationId: string,
    eventId: string,
    locale: CmsLocale,
    executor: DatabaseExecutor = this.db,
  ) {
    const rows = await this.repository.published(
      organizationId,
      locale,
      executor,
      eventId,
    );
    const result = [];
    for (const row of rows) {
      try {
        const page = await this.publicReader.project(
          organizationId,
          row.id,
          locale,
          row.revision,
          row.kind,
          true,
          executor,
        );
        result.push({ moduleKey: row.moduleKey!, page });
      } catch (error) {
        if (!(error instanceof DomainError || error instanceof z.ZodError))
          throw error;
      }
    }
    return result;
  }
  async requireEventLanding(
    organizationId: string,
    eventId: string,
    tx: Transaction,
  ) {
    const rows = await this.repository.published(
      organizationId,
      undefined,
      tx,
      eventId,
    );
    if (!rows.some((row) => row.moduleKey === "website"))
      throw new DomainError(
        "EVENT_LANDING_REQUIRED",
        "Publish a Website page in at least one language before publishing event details.",
        409,
      );
  }
  publicHome(locale: unknown) {
    return this.publicReader.publicHome(locale);
  }
  publicEventsPage(locale: unknown) {
    return this.publicReader.publicEventsPage(locale);
  }
  publicSitemap() {
    return this.publicReader.publicSitemap();
  }
  publicPageCards(locale: unknown) {
    return this.publicReader.pageCards(locale);
  }

  getSite(actor: TrustedActor, locale: unknown, executor?: DatabaseExecutor) {
    return this.site.get(actor, locale, executor);
  }
  saveSite(actor: TrustedActor, input: unknown, executor?: Transaction) {
    return this.site.save(actor, input, executor);
  }
  publishSite(
    actor: TrustedActor,
    input: unknown,
    scope: "website" | "menu" = "website",
    executor?: Transaction,
  ) {
    return this.site.publish(actor, input, scope, executor);
  }
  publicSite(locale: unknown) {
    return this.site.publicSite(locale);
  }
  previewSite(actor: TrustedActor, locale: unknown) {
    return this.site.preview(actor, locale);
  }
  activateAppearance(actor: TrustedActor, input: unknown) {
    return this.site.activateAppearance(actor, input);
  }
  restoreAppearance(actor: TrustedActor, input: unknown) {
    return this.site.restoreAppearance(actor, input);
  }

  private async load(
    organizationId: string,
    id: string,
    locale: CmsLocale,
    executor: DatabaseExecutor = this.db,
  ) {
    const content = await this.repository.content(organizationId, id, executor);
    const variant = await this.repository.variant(
      organizationId,
      id,
      locale,
      executor,
    );
    if (!content || !variant?.draftRevisionId) this.notFound();
    const revision = await this.repository.revision(
      variant.id,
      variant.draftRevisionId,
      executor,
    );
    if (!revision) this.notFound();
    return { content, variant, revision };
  }

  private editable(
    archivedAt: Date | null,
    variant: Variant,
    expected: string,
  ) {
    if (archivedAt)
      throw new DomainError(
        "CONTENT_ARCHIVED",
        "This content is archived. Restore it from Pages or duplicate it to create an editable draft.",
        409,
      );
    if (variant.draftRevisionId !== expected) {
      throw new DomainError(
        "REVISION_CONFLICT",
        "Another editor saved this draft. Your changes are preserved; reload before saving again.",
        409,
      );
    }
  }

  private record(
    tx: Transaction,
    actor: TrustedActor,
    organizationId: string,
    action: string,
    targetId: string,
  ) {
    return this.audit.record(tx, {
      organizationId,
      actorUserId: actor.userId,
      action,
      targetId,
    });
  }

  private notFound(): never {
    throw new DomainError(
      "CONTENT_NOT_FOUND",
      "The requested content is unavailable.",
      404,
    );
  }
}
