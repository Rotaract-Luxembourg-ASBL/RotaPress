import "server-only";
import { and, eq } from "drizzle-orm";
import { cmsContent } from "@schema/cms";
import {
  DomainError,
  type DatabaseExecutor,
} from "../../core/authorization/AuthorizationService";

/**
 * A project may point at one of its own club's website pages. Browser-supplied
 * page IDs are never trusted: the page must exist in the same organization, be
 * an ordinary website page (not an event page or site part) and not be archived.
 */
export class ProjectDetailPagePolicy {
  async require(
    organizationId: string,
    pageId: string | null,
    executor: DatabaseExecutor,
  ): Promise<void> {
    if (!pageId) return;
    const [page] = await executor
      .select({
        kind: cmsContent.kind,
        eventId: cmsContent.eventId,
        archivedAt: cmsContent.archivedAt,
      })
      .from(cmsContent)
      .where(
        and(
          eq(cmsContent.id, pageId),
          eq(cmsContent.organizationId, organizationId),
        ),
      );
    if (!page || page.kind !== "page" || page.eventId)
      throw new DomainError(
        "PROJECT_DETAIL_PAGE_UNAVAILABLE",
        "Choose one of your website pages as the detail page.",
        422,
      );
    if (page.archivedAt)
      throw new DomainError(
        "PROJECT_DETAIL_PAGE_ARCHIVED",
        "The chosen detail page is archived. Restore it or choose another page.",
        422,
      );
  }
}
