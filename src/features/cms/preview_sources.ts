import "server-only";
import {
  DomainError,
  type TrustedActor,
} from "@/core/authorization/AuthorizationService";
import type { ProjectService } from "@/features/projects/ProjectService";
import type { PublicProject } from "@/features/projects/project_schemas";
import { flattenBlocks, type Block, type PublicPage } from "./cms_schemas";

/** Whether a page, or a section it reuses, contains a block of this type. */
export function pageUses(
  page: Pick<PublicPage, "data" | "sections">,
  type: Block["type"],
): boolean {
  return [page.data, ...Object.values(page.sections)].some((data) =>
    flattenBlocks(data.content).some((block) => block.type === type),
  );
}

/**
 * Saved project drafts for a signed-in website preview, in the public list's
 * order. Only private preview routes may call this; public pages keep reading
 * published projects through ProjectReader.
 */
export async function draftProjects(
  projects: Pick<ProjectService, "query">,
  actor: TrustedActor,
): Promise<PublicProject[]> {
  try {
    const { items } = await projects.query(actor, {
      status: "active",
      pageSize: 100,
    });
    return items
      .map(({ id, slug, draft }) => {
        // Preview cards are unlinked; the chosen detail page stays out of them.
        const card: PublicProject & { detailPageId?: string | null } = {
          id,
          slug,
          ...draft,
        };
        delete card.detailPageId;
        return card;
      })
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } catch (error) {
    // Projects switched off or no editing permission: the block shows nothing.
    if (error instanceof DomainError) return [];
    throw error;
  }
}
