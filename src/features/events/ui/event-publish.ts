import { request } from "@/ui/api";
import { confirmDialog } from "@/ui/confirm";
import type { CmsSummary } from "../../cms/cms_schemas";
import type { EventModuleState } from "../event_modules";
import type { EventDraft, EventFields } from "../event_schemas";
import { eventWhenLine } from "./event-when";

/** What the event screen reads about pages, tools and what visitors see. */
export type EventWorkspaceData = {
  modules: EventModuleState[];
  pages: CmsSummary[];
  registrationAuthority: "none" | "native" | "luma";
  publishedAt: string | null;
  publishedVisibility: EventFields["visibility"] | null;
  publishedDetails: EventFields | null;
};

export const audienceLabel = {
  public: "On the website",
  unlisted: "Link only",
  private: "Team only",
} as const;

const moments = ["startsAt", "endsAt"] as const;
const texts = [
  "title",
  "description",
  "timezone",
  "venue",
  "visibility",
] as const;

function sameDetails(saved: EventFields, published: EventFields) {
  const moment = (value: string | null) =>
    value ? new Date(value).getTime() : null;
  return (
    moments.every((key) => moment(saved[key]) === moment(published[key])) &&
    texts.every((key) => saved[key] === published[key])
  );
}

/** For someone who may edit but not publish: who can. */
export function askToPublish(event: EventDraft, what = "it") {
  const name = event.manager?.name.trim();
  return name
    ? `Ask ${name}, the event manager, to publish ${what}.`
    : `Ask the event manager to publish ${what}.`;
}

/** What Publish would do now, read from the saved event and its pages. */
export function eventPublishPlan(
  event: EventDraft,
  workspace?: EventWorkspaceData,
) {
  const pages = (workspace?.pages ?? []).filter(
    (page) => page.moduleKey === "website" && !page.archived,
  );
  const live = pages.find((page) => page.publishedRevisionId);
  const landing =
    live ?? pages.find((page) => page.locale === "en") ?? pages[0];
  const published = workspace?.publishedDetails ?? null;
  const detailsChanged = Boolean(
    event.published && published && !sameDetails(event, published),
  );
  const allowed =
    Boolean(landing) &&
    event.capabilities.includes("events.publish") &&
    !event.archived &&
    !event.cancelled &&
    Boolean(
      workspace?.modules.some(
        (module) => module.key === "website" && module.state === "enabled",
      ),
    );
  return {
    /** Never published: the details and the page go out together. */
    first: !event.published,
    /** Saved details differ from what visitors see. */
    detailsChanged,
    /** A published page has a newer saved draft; that is published from the page. */
    pageChanged: pages.some(
      (page) =>
        page.publishedRevisionId &&
        page.draftRevisionId !== page.publishedRevisionId,
    ),
    /** The published page, or the one that would go out first. */
    landing,
    live,
    canPublish: allowed && (!event.published || detailsChanged),
  };
}
export type EventPublishPlan = ReturnType<typeof eventPublishPlan>;

/** One short question before anything becomes public. */
export function confirmPublish(event: EventDraft, plan: EventPublishPlan) {
  return confirmDialog({
    title: plan.first ? "Publish this event?" : "Publish these changes?",
    item: event.title,
    detail: [
      eventWhenLine(event),
      event.venue || "No venue set",
      audienceLabel[event.visibility],
    ].join(" · "),
    line:
      event.visibility === "private"
        ? "Only your team can open it."
        : plan.first
          ? "Visitors can open the event page."
          : "Visitors see the new details.",
    confirmLabel: "Publish",
  });
}

/**
 * Publish the saved details, with the page the first time. The server checks
 * authority, the event version and the page revision again.
 */
export function publishEvent(event: EventDraft, plan: EventPublishPlan) {
  return request<EventDraft>(`/api/admin/events/${event.id}/publication`, {
    method: "POST",
    body: JSON.stringify({
      expectedVersion: event.version,
      operation: "publish",
      confirmed: true,
      pages:
        plan.live || !plan.landing
          ? []
          : [
              {
                id: plan.landing.id,
                locale: plan.landing.locale,
                expectedRevisionId: plan.landing.draftRevisionId,
              },
            ],
    }),
  });
}
