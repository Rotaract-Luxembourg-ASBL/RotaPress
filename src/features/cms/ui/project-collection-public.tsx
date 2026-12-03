import "server-only";
import Link from "next/link";
import { services } from "@/composition/services";
import { ProjectCards } from "@/features/projects/ui/project-public";
import type { PublicProject } from "@/features/projects/project_schemas";
import type { CmsLocale } from "../cms_schemas";
import type { BlockProps } from "./block-renderers";

/** Published projects; a signed-in preview passes saved drafts instead. */
export async function PublicProjectCollection({
  previewItems,
  ...props
}: BlockProps<"ProjectCollection"> & {
  locale?: CmsLocale;
  previewItems?: PublicProject[];
}) {
  const items = (
    previewItems ?? (await services.projectReader.publicList(props.locale))
  )
    .filter(
      (project) => props.status === "all" || project.status === props.status,
    )
    .slice(0, props.limit);
  if (!items.length) return null;
  return (
    <section className="cms-block project-collection">
      <header className="project-collection-heading">
        <h2>{props.title}</h2>
        {props.introduction && <p>{props.introduction}</p>}
      </header>
      <ProjectCards items={items} preview={Boolean(previewItems)} />
      <p className="cms-events-more">
        <Link href="/projects" className="text-link">
          Explore all projects →
        </Link>
      </p>
    </section>
  );
}
