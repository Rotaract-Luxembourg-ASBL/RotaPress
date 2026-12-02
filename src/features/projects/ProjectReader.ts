import "server-only";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { installation } from "@schema/club";
import { cmsContent, cmsRevision, cmsVariant } from "@schema/cms";
import { mediaAsset } from "@schema/media";
import { project } from "@schema/projects";
import type { DatabaseExecutor } from "../../core/authorization/AuthorizationService";
import { FeatureAvailability } from "../../core/features/FeatureAvailability";
import type { Database } from "../../infrastructure/database/client";
import { projectContentSchema, type PublicProject } from "./project_schemas";

type Locale = "en" | "fr" | "lb";
const localeOrder: Locale[] = ["en", "fr", "lb"];

/** Public projections deliberately never select a draft or private editorial metadata. */
export class ProjectReader {
  private readonly features: FeatureAvailability;
  constructor(private readonly db: Database) {
    this.features = new FeatureAvailability(db);
  }

  async publicList(locale: Locale = "en"): Promise<PublicProject[]> {
    const id = await this.organizationId();
    return id ? this.published(id, this.db, undefined, locale) : [];
  }

  async publicBySlug(
    slug: string,
    locale: Locale = "en",
  ): Promise<PublicProject | null> {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug) || slug.length > 180)
      return null;
    const id = await this.organizationId();
    return id
      ? ((await this.published(id, this.db, slug, locale))[0] ?? null)
      : null;
  }

  async published(
    organizationId: string,
    executor: DatabaseExecutor = this.db,
    slug?: string,
    locale: Locale = "en",
  ): Promise<PublicProject[]> {
    if (!(await this.features.enabled(organizationId, "projects", executor)))
      return [];
    const rows = await executor
      .select({
        id: project.id,
        slug: project.slug,
        content: project.published,
      })
      .from(project)
      .where(
        and(
          eq(project.organizationId, organizationId),
          eq(project.archived, false),
          isNotNull(project.published),
          slug ? eq(project.slug, slug) : undefined,
        ),
      )
      .orderBy(project.id);
    const published = rows.flatMap((row) => {
      const content = projectContentSchema.safeParse(row.content);
      return content.success
        ? [{ id: row.id, slug: row.slug, ...content.data }]
        : [];
    });
    const assetIds = [
      ...new Set(
        published.flatMap((item) => [
          ...(item.coverImageId ? [item.coverImageId] : []),
          ...item.photos.map((photo) => photo.assetId),
        ]),
      ),
    ];
    // Files made private after publication drop out instead of breaking.
    const publicAlts = new Map<string, string>();
    for (let offset = 0; offset < assetIds.length; offset += 256) {
      const assets = await executor
        .select({ id: mediaAsset.id, alt: mediaAsset.alt })
        .from(mediaAsset)
        .where(
          and(
            eq(mediaAsset.organizationId, organizationId),
            eq(mediaAsset.visibility, "public"),
            inArray(mediaAsset.id, assetIds.slice(offset, offset + 256)),
          ),
        );
      for (const asset of assets) publicAlts.set(asset.id, asset.alt);
    }
    const pages = await this.detailPages(
      organizationId,
      published.flatMap((item) =>
        item.detailPageId ? [item.detailPageId] : [],
      ),
      locale,
      executor,
    );
    // The chosen page's ID stays private: it may name an unpublished page.
    return published.map(({ detailPageId, ...item }) => {
      const coverAlt = item.coverImageId
        ? publicAlts.get(item.coverImageId)
        : undefined;
      const href = detailPageId ? pages.get(detailPageId) : undefined;
      return {
        ...item,
        photos: item.photos.filter((photo) => publicAlts.has(photo.assetId)),
        ...(coverAlt === undefined ? {} : { coverAlt }),
        ...(href ? { href } : {}),
      };
    });
  }

  /**
   * Public addresses of chosen detail pages. Only this club's live website pages
   * qualify: drafts, archived pages and event pages never become a project link.
   */
  private async detailPages(
    organizationId: string,
    ids: string[],
    locale: Locale,
    executor: DatabaseExecutor,
  ) {
    const unique = [...new Set(ids)];
    const found = new Map<string, Map<Locale, string>>();
    for (let offset = 0; offset < unique.length; offset += 256) {
      const rows = await executor
        .select({
          id: cmsContent.id,
          locale: cmsVariant.locale,
          slug: cmsRevision.slug,
        })
        .from(cmsContent)
        .innerJoin(cmsVariant, eq(cmsVariant.contentId, cmsContent.id))
        .innerJoin(
          cmsRevision,
          eq(cmsRevision.id, cmsVariant.publishedRevisionId),
        )
        .where(
          and(
            eq(cmsContent.organizationId, organizationId),
            eq(cmsVariant.organizationId, organizationId),
            inArray(cmsContent.id, unique.slice(offset, offset + 256)),
            eq(cmsContent.kind, "page"),
            isNull(cmsContent.eventId),
            isNull(cmsContent.archivedAt),
          ),
        );
      for (const row of rows) {
        const locales = found.get(row.id) ?? new Map<Locale, string>();
        locales.set(row.locale, row.slug);
        found.set(row.id, locales);
      }
    }
    const hrefs = new Map<string, string>();
    for (const [id, locales] of found) {
      const chosen = [locale, ...localeOrder].find((item) => locales.has(item));
      if (chosen) hrefs.set(id, `/pages/${chosen}/${locales.get(chosen)}`);
    }
    return hrefs;
  }

  private async organizationId() {
    const [row] = await this.db
      .select({ id: installation.organizationId })
      .from(installation)
      .where(eq(installation.id, 1));
    return row?.id;
  }
}
