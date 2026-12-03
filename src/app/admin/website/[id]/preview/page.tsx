import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { cmsLocaleSchema, isSitePart } from "@/features/cms/cms_schemas";
import { CmsPublicPage } from "@/ui/cms-public-page";
import { EventPublicDetails } from "@/features/events/ui/event-public-details";
import {
  DomainError,
  type TrustedActor,
} from "@/core/authorization/AuthorizationService";
import type { CmsLocale, PublicPage } from "@/features/cms/cms_schemas";
import { draftProjects, pageUses } from "@/features/cms/preview_sources";
import { listPageNumber, listQuery } from "@/features/cms/news";

/**
 * The saved draft website around a page. When it cannot be shown, the preview
 * falls back to the published one; a setup problem the club can fix, such as
 * a header missing in this language, comes back as a notice.
 */
async function draftWebsite(
  actor: TrustedActor,
  locale: CmsLocale,
  page: PublicPage,
) {
  try {
    return {
      website: await services.websiteSetup.previewWebsite(actor, {
        locale,
        cards: pageUses(page, "PageCollection"),
      }),
    };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return {
      website: null,
      notice: error.status === 422 ? error.message : undefined,
    };
  }
}

function Unavailable({ message }: { message: string }) {
  return (
    <main className="panel">
      <h1>Preview unavailable</h1>
      <p>{message}</p>
    </main>
  );
}

export const dynamic = "force-dynamic";
export default async function DraftPreview({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    locale?: string;
    appearance?: string;
    snapshot?: string;
    page?: string;
  }>;
}) {
  const actor = await getActor(await headers());
  if (!actor) redirect("/sign-in?next=/admin");
  const query = await searchParams;
  const locale = cmsLocaleSchema.parse(query.locale ?? "en");
  const snapshot = query.snapshot;
  const id = (await params).id;
  let unsaved;
  let page;
  try {
    unsaved = snapshot
      ? await services.previews.read(actor, id, locale, snapshot)
      : null;
    // A page without this language has nothing to preview.
    page = unsaved?.page ?? (await services.cms.preview(actor, id, locale));
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return <Unavailable message={error.message} />;
  }
  const draftAppearance = query.appearance === "draft";
  const siteFor = () =>
    draftAppearance
      ? services.cms.previewSite(actor, locale)
      : services.cms.publicSite(locale);
  if (isSitePart(page.kind)) {
    const [club, site] = await Promise.all([
      services.organization.publicIdentity(),
      unsaved?.site ?? siteFor(),
    ]);
    const home = await services.cms.publicHome(locale);
    const contextPage = home.page ?? {
      ...page,
      kind: "page" as const,
      title: "Page content",
      data: { root: { props: {} }, content: [] },
      sections: {},
    };
    return (
      <CmsPublicPage
        page={contextPage}
        site={{ ...site, [page.kind]: page.data }}
        club={club}
        preview
        previewLabel={`Private shared ${page.kind} preview. Publishing applies to every ${locale.toUpperCase()} page. These changes are not published.`}
      />
    );
  }
  const detail = await services.cms.detail(actor, page.id, locale);
  const currentEvent = detail.event
    ? await services.events.detail(actor, detail.event.id)
    : null;
  const event = unsaved?.event ?? currentEvent;
  // A website page shows the saved draft header, footer, menu, pages and
  // projects around it. Event pages keep their own presentation.
  const { website: draft = null, notice } = detail.event
    ? {}
    : await draftWebsite(actor, locale, page);
  const [club, site, projects] = await Promise.all([
    services.organization.publicIdentity(),
    unsaved?.site ?? draft?.site ?? siteFor(),
    draft && pageUses(page, "ProjectCollection")
      ? draftProjects(services.projects, actor)
      : undefined,
  ]);
  const label = event
    ? `Private event preview: ${event.title}. ${snapshot ? "Unsaved changes" : "Saved draft"}; publication remains unchanged.`
    : snapshot
      ? unsaved?.site
        ? "Private combined preview: unsaved page and saved website, menu and shared drafts. Nothing has been published."
        : "Private preview of unsaved changes. Nothing has been saved or published."
      : undefined;
  return (
    <CmsPublicPage
      page={page}
      site={site}
      club={club}
      eventId={detail.event?.id}
      eventDetails={event ?? undefined}
      preview
      previewCards={draft?.cards}
      previewProjects={projects}
      listPage={listPageNumber(query.page)}
      listQuery={listQuery(query)}
      previewLabel={
        notice && !unsaved?.site
          ? `${label ?? "Private draft preview."} ${notice} Until then, this preview shows the published header, footer and menu.`
          : label
      }
      beforeContent={
        event ? (
          <EventPublicDetails
            event={event}
            cancelled={currentEvent?.cancelled}
            locale={locale}
            pageData={page.data}
          />
        ) : undefined
      }
    />
  );
}
