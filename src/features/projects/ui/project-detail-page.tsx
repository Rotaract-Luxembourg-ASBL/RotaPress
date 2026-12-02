"use client";

import Link from "next/link";
import { useResource } from "@/ui/api";
import { StatusBadge } from "@/ui/collection";
import { Icon } from "@/ui/icon";
import type { CmsSummary } from "@/features/cms/cms_schemas";

type PageChoice = {
  id: string;
  title: string;
  locale: string;
  published: boolean;
  archived: boolean;
};

/** One row per website page, in English when it has an English version. */
function pageChoices(items: CmsSummary[]): PageChoice[] {
  const pages = new Map<string, PageChoice>();
  for (const item of items) {
    if (item.kind !== "page" || item.moduleKey) continue;
    const known = pages.get(item.id);
    const published = Boolean(item.publishedRevisionId) && !item.archived;
    if (!known || (item.locale === "en" && known.locale !== "en"))
      pages.set(item.id, {
        id: item.id,
        title: item.title,
        locale: item.locale,
        published: published || Boolean(known?.published),
        archived: item.archived,
      });
    else if (published) known.published = true;
  }
  return [...pages.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function ProjectDetailPage({
  value,
  onChange,
  disabled,
  canCreate,
  creating,
  onCreate,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
  /** False while there are unsaved edits: the new page copies the saved project. */
  canCreate: boolean;
  creating: boolean;
  onCreate: () => void;
}) {
  const { data, error, refresh } = useResource<{ items: CmsSummary[] }>(
    "/api/admin/cms/content",
  );
  const choices = data ? pageChoices(data.items) : [];
  const chosen = choices.find((page) => page.id === value);
  const selectable = choices.filter(
    (page) => !page.archived || page.id === value,
  );
  return (
    <section className="panel form-stack" aria-label="Detail page">
      <h2>Detail page</h2>
      <label>
        Page visitors open
        <select
          aria-label="Detail page"
          value={value ?? ""}
          disabled={disabled || !data}
          onChange={(event) => onChange(event.target.value || null)}
        >
          <option value="">Built-in project page</option>
          {value && data && !chosen && (
            <option value={value}>Page no longer available</option>
          )}
          {selectable.map((page) => (
            <option key={page.id} value={page.id}>
              {page.title}
              {page.archived ? " (archived)" : ""}
            </option>
          ))}
        </select>
        <span className="field-help">
          For a flagship project with its own gallery, figures and history.
        </span>
      </label>
      {error && (
        <p className="field-help" role="alert">
          Website pages could not be loaded.{" "}
          <button type="button" className="inline-button" onClick={refresh}>
            Try again
          </button>
        </p>
      )}
      {value && chosen && (
        <div className="project-detail-page-state">
          <StatusBadge
            tone={
              chosen.archived
                ? "danger"
                : chosen.published
                  ? "success"
                  : "warning"
            }
          >
            {chosen.archived
              ? "Archived page"
              : chosen.published
                ? "Page published"
                : "Page not published yet"}
          </StatusBadge>
          <span className="field-help">
            {chosen.published && !chosen.archived
              ? "Project links open this page once the project is published."
              : "Visitors see the built-in project page until this page is published."}
          </span>
          <Link
            href={`/admin/website/${chosen.id}?locale=${chosen.locale}`}
            target="_blank"
            className="text-link"
          >
            Edit page <Icon name="external" />
          </Link>
        </div>
      )}
      {!value && (
        <div className="project-detail-page-create">
          <button
            type="button"
            className="button button-outline button-small"
            disabled={disabled || !canCreate || creating}
            onClick={onCreate}
          >
            {creating ? "Creating page…" : "Create a page for this project"}
          </button>
          <span className="field-help">
            {canCreate
              ? "Starts a draft website page with the title, cover, story and photos."
              : "Save your changes first. The page copies the saved project."}
          </span>
        </div>
      )}
    </section>
  );
}
