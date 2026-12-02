"use client";

import Link from "next/link";
import { useState } from "react";
import type { CalendarFeed } from "@/features/calendar/calendar_schemas";
import { dateInZone } from "@/features/calendar/ui/calendar-view";
import type { RegistrationDto } from "@/features/events/registration_schemas";
import { type CurrentUser, useResource } from "./api";
import { Icon } from "./icon";
import { MemberInvitations } from "./member-bookings";
import { MembershipStatusCard, membershipState } from "./member-membership";
import { Loading, Notice } from "./primitives";

/** The next club activities this account can see, from the club calendar. */
function ComingUp({ timezone }: { timezone: string }) {
  const [now] = useState(() => new Date());
  const from = dateInZone(now.toISOString(), timezone);
  const to = new Date(new Date(from + "T12:00:00Z").getTime() + 60 * 86400000)
    .toISOString()
    .slice(0, 10);
  const { data, error, refresh } = useResource<CalendarFeed>(
    "/api/calendar?" + new URLSearchParams({ from, to, timezone }),
  );
  const items = data?.occurrences
    .filter(
      (item) =>
        !item.cancelled && new Date(item.endsAt).getTime() > now.getTime(),
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 4);
  return (
    <section
      className="member-card member-coming-up"
      aria-labelledby="member-coming-up-title"
    >
      <header className="member-card-heading">
        <h2 id="member-coming-up-title">Coming up</h2>
        <Link className="text-link" href="/membership?tab=calendar">
          Full calendar
        </Link>
      </header>
      {error && (
        <Notice>
          Activities could not be loaded.{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      {data && !error && items?.length ? (
        <ul className="member-rows">
          {items.map((item) => {
            const date = item.allDay
              ? item.date
              : dateInZone(item.startsAt, timezone);
            const day = new Date(date + "T12:00:00Z");
            return (
              <li key={item.id}>
                <Link
                  className="member-row member-row-link"
                  href={`/membership?tab=calendar&date=${date}`}
                >
                  <span className="member-date" aria-hidden="true">
                    <small>
                      {day.toLocaleDateString("en-GB", {
                        month: "short",
                        timeZone: "UTC",
                      })}
                    </small>
                    <strong>{day.getUTCDate()}</strong>
                  </span>
                  <span className="member-row-copy">
                    <strong>{item.title}</strong>
                    <span>
                      {item.allDay
                        ? "All day"
                        : new Date(item.startsAt).toLocaleTimeString("en-GB", {
                            timeZone: timezone,
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                      {item.location ? ` · ${item.location}` : ""}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        data &&
        !error && (
          <p className="member-empty-line">
            Nothing planned in the next 60 days.
          </p>
        )
      )}
      <footer className="member-card-footer">
        <Link
          className="text-link"
          href="/membership?tab=calendar&view=subscriptions"
        >
          <Icon name="mail" width={16} height={16} /> Email reminders
        </Link>
        <span>Times in {timezone.replaceAll("_", " ")}</span>
      </footer>
    </section>
  );
}

/** A short look at confirmed bookings; the Bookings area has the full history. */
function NextBookings() {
  const { data, error, refresh } = useResource<{
    registrations: RegistrationDto[];
    total: number;
  }>("/api/registrations?status=confirmed&pageSize=3");
  return (
    <section
      className="member-card member-next-bookings"
      aria-labelledby="member-next-bookings-title"
    >
      <header className="member-card-heading">
        <h2 id="member-next-bookings-title">Your bookings</h2>
        <Link className="text-link" href="/membership?tab=bookings">
          All bookings
        </Link>
      </header>
      {error && (
        <Notice>
          Bookings could not be loaded.{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      {data && data.registrations.length > 0 && (
        <ul className="member-rows" data-private>
          {data.registrations.map((item) => (
            <li key={item.id} className="member-row">
              <span className="member-row-icon" aria-hidden="true">
                <Icon name="ticket" />
              </span>
              <span className="member-row-copy">
                <strong>{item.eventTitle}</strong>
              </span>
              <span className="member-row-status">
                <span className="member-chip member-chip-success">
                  Confirmed
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && data.registrations.length === 0 && (
        <div className="member-empty member-empty-compact">
          <p>No bookings yet.</p>
          <Link className="button button-outline button-small" href="/events">
            Browse events
          </Link>
        </div>
      )}
    </section>
  );
}

export function MemberHome({
  me,
  timezone,
  onMembershipChanged,
}: {
  me: CurrentUser;
  timezone: string;
  onMembershipChanged: () => void;
}) {
  const { calendar, events } = me.features;
  // Invitations waiting come before an invitation to join the club.
  const joining = membershipState(me) === "none";
  const membership = (
    <MembershipStatusCard me={me} onChanged={onMembershipChanged} />
  );
  return (
    <div className="member-stack">
      {!joining && membership}
      {events && <MemberInvitations preview />}
      {joining && membership}
      {calendar || events ? (
        <div className="member-overview-grid">
          {calendar && <ComingUp timezone={timezone} />}
          {events && <NextBookings />}
        </div>
      ) : (
        <section className="member-card member-empty">
          <Icon name="website" />
          <h3>Nothing planned here yet</h3>
          <Link className="button button-outline button-small" href="/">
            Visit the club website
          </Link>
        </section>
      )}
    </div>
  );
}
