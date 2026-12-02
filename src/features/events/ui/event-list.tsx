"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useCurrentUser } from "@/ui/admin-shell";
import { useResource } from "@/ui/api";
import { Icon } from "@/ui/icon";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import {
  Collection,
  CollectionEmpty,
  CollectionRow,
  CollectionToolbar,
  FilterTabs,
  StatusBadge,
} from "@/ui/collection";
import type { EventCollection } from "../event_collection";
import type { EventSummary } from "../event_schemas";
import { useCollectionLocation } from "@/ui/collection-location";
import { CollectionPagination } from "@/ui/collection-pagination";
import { EventArchiveAction } from "./event-archive-action";
import { EventActionsMenu } from "./event-actions-menu";
import { EventCreateDialog } from "./event-create-dialog";
import { EventDateTile } from "./event-date-tile";
import { eventCountdown, eventWhenLine } from "./event-when";

/** One row of views; each has its natural order, so there is no sort control. */
const views = {
  upcoming: {
    label: "Upcoming",
    query: { status: "active", timing: "upcoming", sort: "starts" },
    count: "upcoming",
    empty: "Nothing coming up",
  },
  past: {
    label: "Past",
    query: { status: "active", timing: "past", sort: "latest" },
    count: "past",
    empty: "No past events",
  },
  drafts: {
    label: "Drafts",
    query: { status: "draft", timing: "all", sort: "starts" },
    count: "draft",
    empty: "No drafts",
  },
  cancelled: {
    label: "Cancelled",
    query: { status: "cancelled", timing: "all", sort: "latest" },
    count: "cancelled",
    empty: "No cancelled events",
  },
  archived: {
    label: "Archived",
    query: { status: "archived", timing: "all", sort: "latest" },
    count: "archived",
    empty: "No archived events",
  },
  all: {
    label: "All",
    query: { status: "active", timing: "all", sort: "latest" },
    count: "active",
    empty: "No events",
  },
} as const satisfies Record<
  string,
  {
    label: string;
    query: Record<string, string>;
    count: keyof EventCollection["counts"];
    empty: string;
  }
>;
type View = keyof typeof views;

/** Links saved before these views existed still open the matching one. */
function requestedView(params: URLSearchParams): View {
  const view = params.get("view");
  if (view && view in views) return view as View;
  const status = params.get("status") ?? "";
  if (status === "draft") return "drafts";
  if (status === "cancelled" || status === "archived") return status;
  const timing = params.get("timing");
  if (timing === "past" || timing === "upcoming") return timing;
  return status === "active" || status === "published" ? "all" : "upcoming";
}
const visibility = {
  public: "On the website",
  unlisted: "Link only",
  private: "Team only",
} as const;

function status(event: EventSummary) {
  if (event.archived) return { label: "Archived", tone: "neutral" } as const;
  if (event.cancelled) return { label: "Cancelled", tone: "danger" } as const;
  if (event.published) return { label: "Published", tone: "success" } as const;
  return { label: "Draft", tone: "warning" } as const;
}

export function EventList({ navigation }: { navigation?: ReactNode }) {
  const { capabilities } = useCurrentUser();
  const { params, page, change } = useCollectionLocation();
  const query = params.get("search") ?? "";
  const view = requestedView(params);
  const returnTo = encodeURIComponent(`/admin/events?${params}`);
  const { data, error, refresh } = useResource<EventCollection>(
    `/api/admin/events?${new URLSearchParams({ page: String(page), search: query, ...views[view].query })}`,
  );
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState("");
  const canCreate = capabilities.includes("events.create");
  // Numbers and rows stay current when someone returns to this tab.
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  const events = data?.events ?? [];
  const now = new Date();
  const create = canCreate && (
    <button className="button button-accent" onClick={() => setCreating(true)}>
      <Icon name="plus" />
      New event
    </button>
  );
  return (
    <div className="event-list">
      <PageHeading title="Events">{create}</PageHeading>
      {navigation}
      {message && <Notice kind="success">{message}</Notice>}
      {error && (
        <Notice>
          {error}{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      <Collection
        label="Your events"
        noun="Event"
        detailLabel="Manager"
        toolbar={
          <div className="event-list-toolbar">
            <FilterTabs
              label="Filter events by status"
              value={view}
              onChange={(next) =>
                change({
                  view: next === "upcoming" ? undefined : next,
                  status: undefined,
                  timing: undefined,
                  sort: undefined,
                })
              }
              options={(Object.keys(views) as View[]).map((key) => ({
                value: key,
                label: views[key].label,
                count: data?.counts[views[key].count],
              }))}
            />
            <CollectionToolbar
              searchLabel="Search events"
              query={query}
              onQuery={(search) => change({ search })}
            />
          </div>
        }
        footer={
          data &&
          data.total > data.pageSize && (
            <CollectionPagination
              {...data}
              noun="events"
              onPage={(next) => change({ page: next }, false)}
            />
          )
        }
      >
        {!data && !error && <Loading />}
        {data && (
          <>
            <ul className="admin-collection-rows">
              {events.map((event) => {
                const state = status(event);
                const countdown =
                  !event.archived && !event.cancelled
                    ? eventCountdown(event, now)
                    : null;
                const href = `/admin/events/${event.id}?returnTo=${returnTo}`;
                return (
                  <CollectionRow
                    key={event.id}
                    icon={<EventDateTile event={event} over={!countdown} />}
                    title={
                      <>
                        <Link href={href}>{event.title}</Link>
                        {countdown && (
                          <span className="event-row-countdown">
                            {countdown}
                          </span>
                        )}
                      </>
                    }
                    description={
                      <>
                        <time dateTime={event.startsAt}>
                          {eventWhenLine(event, now)}
                        </time>
                        {event.venue && ` · ${event.venue}`}
                      </>
                    }
                    status={
                      <div className="event-row-status">
                        <StatusBadge tone={state.tone}>
                          {state.label}
                        </StatusBadge>
                        {event.published &&
                          !event.archived &&
                          !event.cancelled && (
                            <span>{visibility[event.visibility]}</span>
                          )}
                      </div>
                    }
                    detail={{
                      label: "Manager",
                      value: event.manager?.name ?? "Unavailable",
                    }}
                    actions={
                      <>
                        {!event.archived && !event.cancelled && (
                          <Link
                            className="text-link"
                            href={`/admin/events/${event.id}?tab=website&returnTo=${returnTo}`}
                          >
                            Design page
                          </Link>
                        )}
                        <Link className="button button-outline" href={href}>
                          {event.archived ? "View event" : "Open event"}
                        </Link>
                        {!event.archived && event.canArchive && (
                          <EventActionsMenu
                            label={`Actions for ${event.title}`}
                          >
                            <EventArchiveAction
                              event={event}
                              onArchived={() => {
                                setMessage(
                                  "Event archived. You can find it under Archived.",
                                );
                                refresh();
                              }}
                            />
                          </EventActionsMenu>
                        )}
                      </>
                    }
                  />
                );
              })}
            </ul>
            {!events.length &&
              (query ? (
                <CollectionEmpty
                  icon="search"
                  title={`Nothing matches “${query}” here`}
                  description="Try another word, or look under All."
                >
                  <button
                    className="button button-outline"
                    onClick={() => change({ search: undefined })}
                  >
                    Clear search
                  </button>
                </CollectionEmpty>
              ) : data.counts.all ? (
                <CollectionEmpty
                  icon="calendar"
                  title={views[view].empty}
                  description={
                    view === "upcoming"
                      ? "Events with a start date in the future appear here."
                      : "Events move here as their state changes."
                  }
                >
                  {view === "upcoming" && create}
                </CollectionEmpty>
              ) : (
                <CollectionEmpty
                  icon="calendar"
                  title="Plan your first event"
                  description="Give it a name and a date. It stays private until you publish it."
                >
                  {create}
                </CollectionEmpty>
              ))}
          </>
        )}
      </Collection>
      {creating && <EventCreateDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
