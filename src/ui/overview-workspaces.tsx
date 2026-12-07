"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { EventDateTile } from "@/features/events/ui/event-date-tile";
import { eventCountdown, eventWhenLine } from "@/features/events/ui/event-when";
import { Icon } from "./icon";
import { Arrow } from "./primitives";
import { StatusBadge } from "./collection";
import { Meter } from "./overview-charts";
import type { OverviewData, OverviewSource } from "./overview-data";
import {
  hasUnpublishedForm,
  hasUnpublishedPage,
  names,
  plural,
  recentActivity,
  signUps,
  when,
  whenInline,
  type TodoItem,
} from "./overview-model";

type Tone = "success" | "warning" | "neutral";
/** As in Settings → Updates: the update task checks every hour. */
const checkOverdueMs = 3 * 60 * 60_000;

/** One quiet line: is the website public, is RotaPress current, when was the last backup. */
export function OverviewStatus({ data }: { data: OverviewData }) {
  const [now] = useState(() => Date.now());
  const items: { key: string; tone: Tone; text: string; href: string }[] = [];
  const site = data.access.website ? data.site.data : undefined;
  if (site)
    items.push({
      key: "website",
      tone: site.published ? "success" : "warning",
      text: site.published ? "Website published" : "Website not published",
      href: "/admin/website",
    });
  const updates = data.access.settings ? data.updates.data : undefined;
  if (updates?.supported) {
    const href = "/admin/settings?tab=updates";
    const check = updates.lastCheck;
    items.push(
      updates.running
        ? {
            key: "updates",
            tone: "neutral",
            text: `Updating to RotaPress ${updates.running.version}`,
            href,
          }
        : updates.available
          ? {
              key: "updates",
              tone: "warning",
              text: `RotaPress ${updates.available.version} is available`,
              href,
            }
          : check?.outcome === "failed" || check?.outcome === "refused"
            ? {
                key: "updates",
                tone: "warning",
                text: "Update check failed",
                href,
              }
            : check && now - Date.parse(check.at) > checkOverdueMs
              ? {
                  key: "updates",
                  tone: "warning",
                  text: `RotaPress ${updates.version} · Check overdue`,
                  href,
                }
              : {
                  key: "updates",
                  tone: check ? "success" : "neutral",
                  text: `RotaPress ${updates.version}${check ? " · Up to date" : ""}`,
                  href,
                },
    );
  }
  const backups = data.access.settings ? data.backups.data : undefined;
  if (backups?.supported) {
    const href = "/admin/settings?tab=backups";
    const latest = backups.backups
      .map((item) => item.createdAt)
      .sort((a, b) => Date.parse(a) - Date.parse(b))
      .at(-1);
    const failed =
      backups.lastResult?.outcome === "failed" &&
      (!latest || Date.parse(backups.lastResult.at) > Date.parse(latest));
    items.push(
      backups.running
        ? { key: "backups", tone: "neutral", text: "Backing up now", href }
        : failed
          ? {
              key: "backups",
              tone: "warning",
              text: "Last backup failed",
              href,
            }
          : latest
            ? {
                key: "backups",
                tone: "success",
                text: `Last backup ${whenInline(latest, now)}`,
                href,
              }
            : { key: "backups", tone: "warning", text: "No backup yet", href },
    );
  }
  if (!items.length) return null;
  return (
    <nav className="overview-status" aria-label="Site status">
      {items.map((item) => (
        <Link key={item.key} href={item.href}>
          <span className={`overview-dot is-${item.tone}`} aria-hidden="true" />
          {item.text}
        </Link>
      ))}
    </nav>
  );
}

export function Panel({
  title,
  area,
  link,
  children,
}: {
  title: string;
  area: "todo" | "coming" | "activity" | "chart" | "highlights";
  link?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className={`overview-panel is-${area}`} aria-label={title}>
      <header>
        <h2>{title}</h2>
        {link && (
          <Link className="text-link" href={link.href}>
            {link.label}
            <Arrow />
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}

export function Problems({ sources }: { sources: [string, OverviewSource][] }) {
  const failed = sources.filter(([, source]) => source.error);
  if (!failed.length) return null;
  return (
    <ul className="overview-problems">
      {failed.map(([label, source]) => (
        <li key={label} role="alert">
          <Icon name="alert" />
          <span>{label} could not be loaded.</span>
          <button
            type="button"
            className="inline-button"
            onClick={source.refresh}
          >
            Try again
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Pending() {
  return (
    <p className="overview-quiet" role="status">
      Loading…
    </p>
  );
}

function Empty({
  text,
  action,
}: {
  text: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="overview-empty">
      <p>{text}</p>
      {action && (
        <Link className="button button-outline" href={action.href}>
          {action.label}
        </Link>
      )}
    </div>
  );
}

/** What needs the person now, most important first, with names rather than totals alone. */
export function OverviewTodo({ data }: { data: OverviewData }) {
  const [now] = useState(() => Date.now());
  const { access } = data;
  const sources: [string, OverviewSource, boolean][] = [
    ["Membership applications", data.members, access.members],
    ["Responses", data.responses, access.responses],
    ["Events", data.eventDrafts, access.events],
    ["Website pages", data.pages, access.website],
    ["Forms", data.forms, access.forms],
    ["Calendar activities", data.activities, access.calendar],
  ];
  const allowed = sources.filter(([, , show]) => show);
  if (!allowed.length) return null;
  const items: TodoItem[] = [];
  const applicants = data.members.data;
  if (access.members && applicants?.counts.pending)
    items.push({
      key: "applications",
      icon: "members",
      title: plural(applicants.counts.pending, "membership application"),
      detail: names(
        applicants.members.map((item) => item.name || item.email),
        applicants.counts.pending,
      ),
      href: "/admin/members?status=pending",
      action: "Review",
    });
  const inbox = data.responses.data;
  if (access.responses && inbox?.counts.new) {
    const latest = inbox.messages.find((item) => item.status === "new");
    items.push({
      key: "responses",
      icon: "mail",
      title: plural(inbox.counts.new, "new response"),
      detail:
        latest &&
        `Latest from ${latest.name}, ${whenInline(latest.receivedAt, now)}`,
      href: "/admin/inbox?status=new",
      action: "Read",
    });
  }
  const drafts = data.eventDrafts.data;
  if (access.events && drafts?.total) {
    const [first] = drafts.events;
    items.push({
      key: "events",
      icon: "calendar",
      title: `${plural(drafts.total, "upcoming event")} not published`,
      detail: names(
        drafts.events.map((event) => event.title),
        drafts.total,
      ),
      href:
        drafts.total === 1 && first
          ? `/admin/events/${first.id}`
          : "/admin/events?view=drafts",
      action: "Open",
    });
  }
  const pages = data.pages.data;
  const pageCount = (pages?.counts.draft ?? 0) + (pages?.counts.changes ?? 0);
  if (access.website && pages && pageCount) {
    const waiting = pages.items.filter(hasUnpublishedPage);
    items.push({
      key: "pages",
      icon: "website",
      title: `${plural(pageCount, "page")} with unpublished changes`,
      detail: names(
        waiting.map((page) => page.title),
        pageCount,
      ),
      href:
        pageCount === 1 && waiting[0]
          ? `/admin/website/${waiting[0].id}?locale=${waiting[0].locale}`
          : "/admin/website?tab=pages",
      action: "Review",
    });
  }
  const forms = data.forms.data;
  if (access.forms && forms?.counts.changes) {
    const waiting = forms.forms.filter(hasUnpublishedForm);
    items.push({
      key: "forms",
      icon: "forms",
      title: `${plural(forms.counts.changes, "form")} with unpublished changes`,
      detail: names(
        waiting.map((form) => form.draft.title),
        forms.counts.changes,
      ),
      href:
        forms.counts.changes === 1 && waiting[0]
          ? `/admin/forms/${waiting[0].id}`
          : "/admin/forms",
      action: "Review",
    });
  }
  const activities = data.activities.data;
  if (access.calendar && activities?.counts.draft)
    items.push({
      key: "calendar",
      icon: "calendar",
      title: `${plural(activities.counts.draft, "calendar activity", "calendar activities")} not published`,
      href: "/admin/calendar",
      action: "Open",
    });
  const loading = allowed.some(([, source]) => !source.data && !source.error);
  const failed = allowed.some(([, source]) => source.error);
  return (
    <Panel title="To do" area="todo">
      {items.length > 0 && (
        <ul className="overview-todo">
          {items.map((item) => (
            <li key={item.key}>
              <Link href={item.href}>
                <span className="overview-icon">
                  <Icon name={item.icon} />
                </span>
                <span className="overview-copy">
                  <strong>{item.title}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </span>
                <span className="overview-action">{item.action}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Problems sources={allowed.map(([label, source]) => [label, source])} />
      {loading && !items.length && <Pending />}
      {!loading && !failed && !items.length && (
        <Empty
          text="You're all caught up."
          action={
            access.createEvents
              ? { href: "/admin/events", label: "Plan an event" }
              : access.website
                ? { href: "/admin/website", label: "Edit website" }
                : undefined
          }
        />
      )}
    </Panel>
  );
}

/** The next events with their saved time and, where the person may read them, sign-ups. */
export function OverviewComingUp({ data }: { data: OverviewData }) {
  const [now] = useState(() => new Date());
  if (!data.access.events) return null;
  return (
    <Panel
      title="Coming up"
      area="coming"
      link={{ href: "/admin/events", label: "All events" }}
    >
      <Problems sources={[["Events", data.events]]} />
      {!data.events.data && !data.events.error && <Pending />}
      {data.events.data &&
        (data.upcoming.length ? (
          <ul className="overview-events">
            {data.upcoming.map((event) => {
              const settings = data.signUps?.get(event.id);
              const line = signUps(settings);
              const soon = eventCountdown(event, now);
              return (
                <li key={event.id}>
                  <Link href={`/admin/events/${event.id}`}>
                    <EventDateTile event={event} />
                    <span className="overview-copy">
                      <strong>{event.title}</strong>
                      <small>
                        {eventWhenLine(event, now)}
                        {event.venue ? ` · ${event.venue}` : ""}
                      </small>
                      {(line || !event.published) && (
                        <span className="overview-event-meta">
                          {line && (
                            <small className="overview-signups">
                              <Icon name="ticket" />
                              {line}
                            </small>
                          )}
                          {!event.published && (
                            <StatusBadge tone="warning">
                              Not published
                            </StatusBadge>
                          )}
                        </span>
                      )}
                      {line && settings?.capacity ? (
                        <Meter
                          value={settings.confirmedCount}
                          limit={settings.capacity}
                          label={`Places taken for ${event.title}`}
                        />
                      ) : null}
                    </span>
                    {soon && <small className="overview-soon">{soon}</small>}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty
            text="No upcoming events."
            action={
              data.access.createEvents
                ? { href: "/admin/events", label: "Plan an event" }
                : undefined
            }
          />
        ))}
    </Panel>
  );
}

/** What happened lately across the workspaces this person can open. */
export function OverviewActivity({ data }: { data: OverviewData }) {
  const [now] = useState(() => Date.now());
  const { access } = data;
  const sources: [string, OverviewSource, boolean][] = [
    ["Responses", data.responses, access.responses],
    ["Membership applications", data.members, access.members],
    ["Website pages", data.pages, access.website],
    ["Forms", data.forms, access.forms],
  ];
  const allowed = sources.filter(([, , show]) => show);
  if (!allowed.length) return null;
  const items = recentActivity({
    messages: (access.responses && data.responses.data?.messages) || [],
    applicants: (access.members && data.members.data?.members) || [],
    pages: (access.website && data.pages.data?.items) || [],
    forms: (access.forms && data.forms.data?.forms) || [],
    skipMembershipResponses: access.members,
  });
  const loading = allowed.some(([, source]) => !source.data && !source.error);
  const failed = allowed.some(([, source]) => source.error);
  return (
    <Panel title="Recent activity" area="activity">
      <Problems
        sources={allowed.map(([label, source]): [string, OverviewSource] => [
          label,
          source,
        ])}
      />
      {loading ? (
        <Pending />
      ) : items.length ? (
        <ul className="overview-activity">
          {items.map((item) => (
            <li key={item.key}>
              <Link href={item.href}>
                <span className="overview-icon">
                  <Icon name={item.icon} />
                </span>
                <span className="overview-copy">
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </span>
                <time dateTime={item.at}>{when(item.at, now)}</time>
              </Link>
            </li>
          ))}
        </ul>
      ) : failed ? null : (
        <Empty
          text="Nothing has happened yet."
          action={
            access.website
              ? { href: "/admin/website", label: "Edit website" }
              : undefined
          }
        />
      )}
    </Panel>
  );
}
