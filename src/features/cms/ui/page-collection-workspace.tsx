"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { CmsLocale } from "../cms_schemas";
import type { PageQuery, PageRow } from "../cms_workspace_schemas";
import { request, errorMessage } from "@/ui/api";
import { useCurrentUser } from "@/ui/admin-shell";
import { Notice, Loading } from "@/ui/primitives";
import { FilterTabs, CollectionToolbar } from "@/ui/collection";
import { PageQuickEdit } from "./page-quick-edit";
import { PageCollectionRow, type PageAction } from "./page-collection-row";
import { PageActionReview, pageActionLabels } from "./page-action-review";
import { PageTreeWorkspace } from "./page-tree-workspace";
import { usePageCollection } from "./use-page-collection";

type Action = PageAction;
const labels = pageActionLabels;
const done: Record<Action, (count: number, noun: string) => string> = {
  publish: (count, noun) =>
    `Published ${count} ${noun}. Visitors now see the latest saved version.`,
  unpublish: (count, noun) =>
    `Unpublished ${count} ${noun}. Visitors can no longer open ${count === 1 ? "it" : "them"}.`,
  archive: (count, noun) =>
    `Archived ${count} ${noun}. Find ${count === 1 ? "it" : "them"} under Archived.`,
  "restore-archived": (count, noun) =>
    `Restored ${count} ${noun} as private ${count === 1 ? "draft" : "drafts"}.`,
};

export function PageCollectionWorkspace({
  kind,
  locale,
  create,
  canLeave,
  menuPageIds = [],
}: {
  kind: "page" | "section";
  locale: CmsLocale;
  create: () => void;
  canLeave: () => boolean;
  /** Pages linked from the saved menu, to mark them in the list. */
  menuPageIds?: string[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const tree = kind === "page" && params.get("view") === "tree";
  const { capabilities } = useCurrentUser();
  const canPublish = capabilities.includes("cms.publish");
  const query: PageQuery = {
    kind,
    locale,
    search: params.get("search") ?? "",
    status: (["draft", "published", "changes", "archived"].includes(
      params.get("status") ?? "",
    )
      ? params.get("status")
      : "all") as PageQuery["status"],
    sort: (["title", "created", "order"].includes(params.get("sort") ?? "")
      ? params.get("sort")
      : "updated") as PageQuery["sort"],
    collection: (["all", "examples"].includes(params.get("collection") ?? "")
      ? params.get("collection")
      : "website") as PageQuery["collection"],
    page: Math.max(
      1,
      Math.min(100000, Math.floor(Number(params.get("page"))) || 1),
    ),
    pageSize: 25,
  };
  const apiQuery = new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)]),
  );
  const { data, error, refresh } = usePageCollection(
    tree ? null : `/api/admin/cms/pages?${apiQuery}`,
  );
  const [selection, setSelection] = useState<Map<string, PageRow>>(new Map());
  const [quickEdit, setQuickEdit] = useState<PageRow>();
  const [review, setReview] = useState<{ action: Action; items: PageRow[] }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const noun = kind === "page" ? "pages" : "sections";
  // Publishing the whole website changes every row's status.
  useEffect(() => {
    window.addEventListener("website-published", refresh);
    return () => window.removeEventListener("website-published", refresh);
  }, [refresh]);
  const editorHref = (id: string) =>
    `/admin/website/${id}?locale=${locale}&returnTo=${encodeURIComponent(`/admin/website?${params}`)}`;
  const update = (values: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values))
      if (value) next.set(key, value);
      else next.delete(key);
    if (!("page" in values)) next.delete("page");
    router.replace(`/admin/website?${next}`, { scroll: false });
  };
  function select(row: PageRow) {
    setProblem("");
    setSelection((current) => {
      const next = new Map(current);
      if (next.has(row.id)) next.delete(row.id);
      else if (next.size < 100) next.set(row.id, row);
      else setProblem("Select up to 100 pages in one action.");
      return next;
    });
  }
  function selectShown() {
    if (!data) return;
    setSelection((current) => {
      const next = new Map(current);
      if (data.items.every((row) => next.has(row.id)))
        for (const row of data.items) next.delete(row.id);
      else
        for (const row of data.items) {
          if (next.size < 100) next.set(row.id, row);
        }
      return next;
    });
  }
  async function apply() {
    if (!review) return;
    setBusy(true);
    setProblem("");
    setMessage("");
    try {
      await request("/api/admin/cms/pages/batch", {
        method: "POST",
        body: JSON.stringify({
          action: review.action,
          items: review.items.map((row) => ({
            id: row.id,
            locale: row.locale,
            expectedRevisionId: row.draftRevisionId,
            archived: row.archived,
          })),
        }),
      });
      setMessage(
        done[review.action](
          review.items.length,
          review.items.length === 1 ? noun.slice(0, -1) : noun,
        ),
      );
      setSelection(new Map());
      setReview(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function duplicate(row: PageRow) {
    if (!canLeave()) return;
    setBusy(true);
    setProblem("");
    try {
      const copy = await request<{ id: string }>(
        `/api/admin/cms/content/${row.id}/duplicate`,
        {
          method: "POST",
          body: JSON.stringify({
            locale,
            title: `${row.title.slice(0, 150)} copy`,
            slug: `${row.slug.slice(0, 85)}-copy`,
          }),
        },
      );
      router.push(editorHref(copy.id));
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="page-collection-workspace"
      aria-label={kind === "page" ? "Website pages" : "Reusable sections"}
    >
      <div className="website-section-heading website-section-actions">
        <div>
          <h2>{kind === "page" ? "Pages" : "Reusable sections"}</h2>
          <p>
            {kind === "page"
              ? "Edit a page, see what visitors see, and publish when it is ready."
              : "Blocks you build once and reuse on several pages."}
          </p>
        </div>
        <div className="cms-actions">
          {kind === "page" && (
            <Link
              className="button button-outline"
              href={`/admin/website?tab=menus&locale=${locale}`}
              onNavigate={(event) => {
                if (!canLeave()) event.preventDefault();
              }}
            >
              Menu and homepage
            </Link>
          )}
          <button className="button button-accent" onClick={create}>
            New {kind === "page" ? "page" : "reusable section"}
          </button>
        </div>
      </div>
      {kind === "page" && (
        <div
          className="page-workspace-views"
          role="group"
          aria-label="Pages view"
        >
          <button
            type="button"
            aria-pressed={!tree}
            onClick={() => {
              if (canLeave())
                update({ view: "", page: params.get("page") ?? "" });
            }}
          >
            List view
          </button>
          <button
            type="button"
            aria-pressed={tree}
            onClick={() => {
              if (canLeave())
                update({ view: "tree", page: params.get("page") ?? "" });
            }}
          >
            Page tree
          </button>
        </div>
      )}
      {tree ? (
        <PageTreeWorkspace key={locale} locale={locale} canLeave={canLeave} />
      ) : (
        <>
          {message && <Notice kind="success">{message}</Notice>}
          {(problem || error) && !review && (
            <Notice>
              {problem || error}{" "}
              <button className="inline-button" onClick={refresh}>
                Refresh list
              </button>
            </Notice>
          )}
          <div className="admin-collection">
            <div className="admin-collection-toolbar">
              <FilterTabs
                label="Publication status"
                value={query.status}
                onChange={(status) => update({ status })}
                options={[
                  {
                    value: "all",
                    label: kind === "page" ? "All pages" : "All sections",
                    count: data?.counts.all,
                  },
                  {
                    value: "draft",
                    label: "Drafts",
                    count: data?.counts.draft,
                  },
                  {
                    value: "published",
                    label: "Published",
                    count: data?.counts.published,
                  },
                  {
                    value: "changes",
                    label: "Changes not published",
                    count: data?.counts.changes,
                  },
                  {
                    value: "archived",
                    label: "Archived",
                    count: data?.counts.archived,
                  },
                ]}
              />
              <CollectionToolbar
                searchLabel={`Search ${noun}`}
                query={query.search}
                onQuery={(search) => update({ search })}
              >
                <label>
                  Show
                  <select
                    value={query.collection}
                    onChange={(event) =>
                      update({ collection: event.target.value })
                    }
                  >
                    <option value="website">On this website</option>
                    <option value="all">Everything saved</option>
                    <option value="examples">Earlier template examples</option>
                  </select>
                </label>
                <label>
                  Sort by
                  <select
                    value={query.sort}
                    onChange={(event) => update({ sort: event.target.value })}
                  >
                    <option value="updated">Recently updated</option>
                    <option value="title">Title</option>
                    <option value="created">Newest first</option>
                    <option value="order">Page order</option>
                  </select>
                </label>
              </CollectionToolbar>
            </div>
            <div className="page-selection-toolbar" aria-label="Page selection">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={Boolean(
                    data?.items.length &&
                    data.items.every((row) => selection.has(row.id)),
                  )}
                  onChange={selectShown}
                  disabled={busy || !data?.items.length}
                />{" "}
                Select all shown
              </label>
              <span role="status">
                {selection.size > 0 ? `${selection.size} selected` : ""}
              </span>
              {selection.size > 0 && (
                <>
                  <button
                    className="button button-outline button-small"
                    onClick={() => setSelection(new Map())}
                    disabled={busy}
                  >
                    Clear selection
                  </button>
                  {canPublish &&
                    (query.status === "archived"
                      ? (["restore-archived"] as const)
                      : (["publish", "unpublish", "archive"] as const)
                    ).map((action) => (
                      <button
                        key={action}
                        className="button button-outline button-small"
                        disabled={busy}
                        onClick={() => {
                          setProblem("");
                          setReview({ action, items: [...selection.values()] });
                        }}
                      >
                        {labels[action]}
                      </button>
                    ))}
                </>
              )}
            </div>
            {!data && !error && <Loading />}
            {data && (
              <ul className="page-workspace-rows">
                {data.items.map((row) => (
                  <PageCollectionRow
                    key={row.id}
                    row={row}
                    selected={selection.has(row.id)}
                    busy={busy}
                    canPublish={canPublish}
                    inMenu={menuPageIds.includes(row.id)}
                    editorHref={editorHref(row.id)}
                    canLeave={canLeave}
                    onSelect={() => select(row)}
                    onQuickEdit={() => setQuickEdit(row)}
                    onDuplicate={() => void duplicate(row)}
                    onReview={(action) => {
                      setProblem("");
                      setReview({ action, items: [row] });
                    }}
                  />
                ))}
              </ul>
            )}
            {data && !data.items.length && (
              <div className="empty-state">
                <h3>No {noun} in this view</h3>
                <button
                  className="button button-outline"
                  onClick={() =>
                    update({ search: "", status: "all", collection: "all" })
                  }
                >
                  Clear filters
                </button>
              </div>
            )}
            {data && (
              <div
                className="page-selection-toolbar"
                aria-label="Page list pagination"
              >
                <span role="status">
                  {data.total} matching {noun} · Page {data.page} of{" "}
                  {Math.max(1, Math.ceil(data.total / data.pageSize))}
                </span>
                <button
                  className="button button-outline button-small"
                  disabled={data.page <= 1}
                  onClick={() => update({ page: String(data.page - 1) })}
                >
                  Previous
                </button>
                <button
                  className="button button-outline button-small"
                  disabled={data.page * data.pageSize >= data.total}
                  onClick={() => update({ page: String(data.page + 1) })}
                >
                  Next
                </button>
              </div>
            )}
          </div>
          {quickEdit && (
            <PageQuickEdit
              item={quickEdit}
              close={() => setQuickEdit(undefined)}
              saved={() => {
                setQuickEdit(undefined);
                setSelection(new Map());
                refresh();
              }}
            />
          )}
          {review && (
            <PageActionReview
              action={review.action}
              items={review.items}
              noun={noun}
              busy={busy}
              problem={problem}
              onCancel={() => setReview(undefined)}
              onConfirm={() => void apply()}
              onReset={() => {
                setReview(undefined);
                setSelection(new Map());
                setProblem("");
                refresh();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
