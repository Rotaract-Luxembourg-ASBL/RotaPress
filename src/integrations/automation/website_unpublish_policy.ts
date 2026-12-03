import "server-only";
import { eq } from "drizzle-orm";
import { cmsSite } from "@schema/cms";
import {
  DomainError,
  type Transaction,
} from "@/core/authorization/AuthorizationService";
import type { CmsRepository } from "@/features/cms/CmsRepository";
import { siteSettingsSchema, type CmsLocale } from "@/features/cms/cms_schemas";

/**
 * A connection may take a page off the website under the same bounds as
 * archiving one: an ordinary club page, and never one that a homepage, menu or
 * Events selection still points at, saved or published. Missing content is left
 * to the CMS, which answers with its usual not-found error; a page with no saved
 * draft in that language is refused, never waved through.
 */
export async function requireUnpublishableClubPage(
  repository: CmsRepository,
  organizationId: string,
  page: { id: string; locale: CmsLocale },
  tx: Transaction,
) {
  const content = await repository.content(organizationId, page.id, tx);
  const variant = await repository.variant(
    organizationId,
    page.id,
    page.locale,
    tx,
  );
  if (!content || !variant) return;
  if (content.kind !== "page" || content.eventId)
    throw new DomainError(
      "AUTOMATION_UNPUBLISH_PAGE_ONLY",
      "Only ordinary club pages can be unpublished by a connection. Event pages follow their event; shared sections, headers and footers are managed in Website administration.",
      422,
    );
  if (!variant.draftRevisionId)
    throw new DomainError(
      "AUTOMATION_UNPUBLISH_NO_DRAFT",
      "This page has no saved draft in this language, so a connection cannot take it offline. Use Website administration.",
      409,
    );
  if (!variant.publishedRevisionId)
    throw new DomainError(
      "AUTOMATION_PAGE_NOT_PUBLISHED",
      "This page is not published in this language; nothing was changed.",
      409,
    );
  const sites = await tx
    .select()
    .from(cmsSite)
    .where(eq(cmsSite.organizationId, organizationId));
  const site = sites.find((item) => item.locale === page.locale);
  const selections = sites
    .flatMap((item) => [item.draft, item.published])
    .filter((settings) => settings !== null)
    .map((settings) => siteSettingsSchema.parse(settings));
  const draft = await repository.revision(
    variant.id,
    variant.draftRevisionId,
    tx,
  );
  const published = await repository.revision(
    variant.id,
    variant.publishedRevisionId,
    tx,
  );
  // With no homepage chosen, the page whose address is "home" is the homepage.
  const draftHomeUnset =
    !site || !siteSettingsSchema.parse(site.draft).homePageId;
  const publishedHomeUnset =
    !site?.published || !siteSettingsSchema.parse(site.published).homePageId;
  if (
    selections.some(
      (settings) =>
        settings.homePageId === page.id ||
        settings.eventsPageId === page.id ||
        settings.navigation.some(
          (item) => "pageId" in item && item.pageId === page.id,
        ),
    ) ||
    (draftHomeUnset && draft?.slug === "home") ||
    (publishedHomeUnset && published?.slug === "home")
  )
    throw new DomainError(
      "AUTOMATION_UNPUBLISH_PAGE_IN_USE",
      "Remove this page from the saved and published homepage, menu and Events selections (website_settings_save, then website_settings_publish) before unpublishing it.",
      409,
    );
}
