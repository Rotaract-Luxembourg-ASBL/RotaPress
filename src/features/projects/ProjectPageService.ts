import "server-only";
import { z } from "zod";
import type { TrustedActor } from "../../core/authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import type { CmsService } from "../cms/CmsService";
import type { ProjectService } from "./ProjectService";
import { projectStarterPage } from "./project_page";
import { projectVersionSchema, type ProjectDto } from "./project_schemas";

/**
 * "Create a page for this project": one transaction creates a private draft
 * website page from the saved project and chooses it as the detail page. A
 * stale project version rolls back the page too. Visitors keep the built-in
 * project story until the page itself is published.
 */
export class ProjectPageService {
  constructor(
    private readonly db: Database,
    private readonly projects: ProjectService,
    private readonly cms: Pick<CmsService, "createDraft">,
  ) {}

  async create(
    actor: TrustedActor,
    id: string,
    input: unknown,
  ): Promise<{ project: ProjectDto; pageId: string }> {
    z.uuid().parse(id);
    const { expectedVersion } = projectVersionSchema.parse(input);
    return this.db.transaction(async (tx) => {
      const current = await this.projects.detail(actor, id, tx);
      const draft = current.draft;
      const pageId = await this.cms.createDraft(
        actor,
        { kind: "page", locale: "en", title: draft.title, templateId: "blank" },
        tx,
        { data: projectStarterPage(draft), socialImageId: draft.coverImageId },
      );
      const project = await this.projects.change(
        actor,
        id,
        "save",
        { expectedVersion, content: { ...draft, detailPageId: pageId } },
        tx,
      );
      return { project, pageId };
    });
  }
}
