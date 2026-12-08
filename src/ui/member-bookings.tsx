"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import type { CollectionPage } from "@/core/collections";
import type { RegistrationDto } from "@/features/events/registration_schemas";
import type { GuestInvitation } from "@/features/guests/guest_schemas";
import { GuestEvent } from "@/features/guests/ui/guest-portal";
import { BookingCodeButton } from "@/features/events/ui/booking-code";
import { errorMessage, request, useResource } from "./api";
import { useCollectionLocation } from "./collection-location";
import { CollectionPagination } from "./collection-pagination";
import { confirmDialog } from "./confirm";
import { Icon } from "./icon";
import { Loading, Notice } from "./primitives";

export const shortDate = (value: string, timeZone?: string) =>
  new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  });

/** A calendar-style date tile; the time zone is the event's own. */
export function DateTile({ value, timeZone }: { value: string; timeZone?: string }) {
  const date = new Date(value);
  return (
    <span className="member-date" aria-hidden="true">
      <small>
        {date.toLocaleDateString("en-GB", { month: "short", timeZone })}
      </small>
      <strong>
        {date.toLocaleDateString("en-GB", { day: "numeric", timeZone })}
      </strong>
    </span>
  );
}

function eventWhen(row: GuestInvitation) {
  return new Date(row.startsAt).toLocaleString("en-GB", {
    timeZone: row.timezone,
    weekday: "short",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Search only helps once a list has more than a page. */
function SearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="member-search">
      <span>{label}</span>
      <span className="member-search-input">
        <Icon name="search" width={16} height={16} aria-hidden="true" />
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </label>
  );
}

function invitationHref(row: GuestInvitation, returnTo: string) {
  return `/membership?tab=bookings&event=${row.eventId}&invitation=${row.id}&returnTo=${encodeURIComponent(returnTo)}`;
}

/** Invitations from event teams. Accepting binds the invitation to this account on the server. */
export function MemberInvitations({ preview = false }: { preview?: boolean }) {
  const { params, change } = useCollectionLocation();
  const router = useRouter();
  const page = Number(params.get("invitationsPage")) || 1;
  const search = params.get("invitationsSearch") ?? "";
  const { data, error, refresh } = useResource<
    CollectionPage & { invitations: GuestInvitation[] }
  >(
    `/api/guest?${new URLSearchParams(preview ? { pageSize: "30" } : { page: String(page), search })}`,
  );
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const returnTo = `/membership?${params}`;
  const rows = preview
    ? data?.invitations.filter((row) => !row.claimed).slice(0, 3)
    : data?.invitations;
  async function accept(row: GuestInvitation) {
    setBusy(row.id);
    setProblem(undefined);
    try {
      await request(`/api/guest/${row.eventId}/${row.id}/claim`, {
        method: "POST",
        body: JSON.stringify({ confirmed: true }),
      });
      router.push(invitationHref(row, returnTo));
    } catch (cause) {
      setProblem(errorMessage(cause));
      setBusy(undefined);
    }
  }
  if (error)
    return (
      <Notice>
        Invitations could not be loaded. {error}{" "}
        <button className="inline-button" onClick={refresh}>
          Try again
        </button>
      </Notice>
    );
  if (!data) return preview ? null : <Loading />;
  // Nothing to show: the section stays out of the way.
  if (!rows?.length && !search) return null;
  return (
    <section
      className="member-card member-invitations"
      aria-labelledby="member-invitations-title"
    >
      <header className="member-card-heading">
        <h2 id="member-invitations-title">
          {preview ? "Invitations for you" : "Invitations"}
        </h2>
        {preview && data.invitations.length > (rows?.length ?? 0) && (
          <Link className="text-link" href="/membership?tab=bookings">
            All invitations
          </Link>
        )}
      </header>
      {!preview && (data.total > data.pageSize || search) && (
        <SearchField
          label="Find an invitation"
          value={search}
          onChange={(value) =>
            change({ invitationsSearch: value, invitationsPage: 1 }, false)
          }
        />
      )}
      {problem && <Notice>{problem}</Notice>}
      {rows?.length ? (
        <ul className="member-rows member-rows-actions" data-private>
          {rows.map((row) => (
            <li key={row.id} className="member-row">
              <DateTile value={row.startsAt} timeZone={row.timezone} />
              <div className="member-row-copy">
                <strong>{row.title}</strong>
                <span>{eventWhen(row)}</span>
              </div>
              <span className="member-row-status">
                <span
                  className={`member-chip ${row.claimed ? "member-chip-success" : "member-chip-info"}`}
                >
                  {row.claimed ? "Accepted" : "Invited"}
                </span>
              </span>
              <span className="member-row-action">
                {row.claimed ? (
                  <Link
                    className="button button-outline button-small"
                    href={invitationHref(row, returnTo)}
                    aria-label={`Open ${row.title}`}
                  >
                    Open
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="button button-accent button-small"
                    disabled={Boolean(busy)}
                    onClick={() => void accept(row)}
                  >
                    {busy === row.id ? "Accepting…" : "Accept invitation"}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="member-empty-line">No invitations match “{search}”.</p>
      )}
      {!preview && data.total > data.pageSize && (
        <CollectionPagination
          {...data}
          noun="invitations"
          onPage={(next) => change({ invitationsPage: next }, false)}
        />
      )}
    </section>
  );
}

const statuses = [
  ["all", "All"],
  ["confirmed", "Confirmed"],
  ["cancelled", "Cancelled"],
] as const;

/** The member's own registrations; cancelling asks once and the server checks ownership. */
function MemberRegistrations() {
  const { params, change } = useCollectionLocation();
  const page = Number(params.get("bookingsPage")) || 1;
  const status = params.get("bookingsStatus") ?? "all";
  const search = params.get("bookingsSearch") ?? "";
  const { data, error, refresh } = useResource<
    CollectionPage & { registrations: RegistrationDto[] }
  >(
    `/api/registrations?${new URLSearchParams({ page: String(page), status, search })}`,
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<string>();
  async function cancel(row: RegistrationDto) {
    setDone(undefined);
    if (
      !(await confirmDialog({
        title: "Cancel your place?",
        item: row.eventTitle,
        line: "It is released for someone else.",
        confirmLabel: "Cancel my place",
        cancelLabel: "Keep my place",
        tone: "danger",
      }))
    )
      return;
    setBusy(true);
    setProblem(undefined);
    try {
      await request(`/api/registrations/${row.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ confirmed: true }),
      });
      setDone(`Your place at ${row.eventTitle} is cancelled.`);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  const filtered = status !== "all" || Boolean(search);
  return (
    <section
      className="member-card member-bookings"
      aria-labelledby="member-bookings-title"
    >
      <header className="member-card-heading">
        <h2 id="member-bookings-title">Your bookings</h2>
        <div
          className="member-filter"
          role="group"
          aria-label="Show bookings"
        >
          {statuses.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              onClick={() =>
                change({ bookingsStatus: value, bookingsPage: 1 }, false)
              }
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      {data && (data.total > data.pageSize || search) && (
        <SearchField
          label="Find a booking"
          value={search}
          onChange={(value) =>
            change({ bookingsSearch: value, bookingsPage: 1 }, false)
          }
        />
      )}
      {done && <Notice kind="success">{done}</Notice>}
      {problem && <Notice>{problem}</Notice>}
      {error && (
        <Notice>
          Bookings could not be loaded. {error}{" "}
          <button className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      {data && data.registrations.length > 0 && (
        <ul className="member-rows member-rows-actions" data-private>
          {data.registrations.map((row) => (
            <li key={row.id} className="member-row">
              <span className="member-row-icon" aria-hidden="true">
                <Icon name="ticket" />
              </span>
              <div className="member-row-copy">
                <strong>{row.eventTitle}</strong>
                <span>
                  {row.status === "cancelled" && row.cancelledAt
                    ? `Cancelled ${shortDate(row.cancelledAt)}`
                    : `Booked ${shortDate(row.createdAt)}`}
                </span>
              </div>
              <span className="member-row-status">
                <span
                  className={`member-chip ${row.status === "confirmed" ? "member-chip-success" : "member-chip-neutral"}`}
                >
                  {row.status === "confirmed" ? "Confirmed" : "Cancelled"}
                </span>
              </span>
              <span className="member-row-action">
                {row.status === "confirmed" && (
                  <BookingCodeButton
                    registrationId={row.id}
                    eventTitle={row.eventTitle}
                  />
                )}
                {row.status === "confirmed" && (
                  <button
                    type="button"
                    className="button button-outline button-small"
                    disabled={busy}
                    onClick={() => void cancel(row)}
                    aria-label={`Cancel booking: ${row.eventTitle}`}
                  >
                    Cancel booking
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && data.registrations.length === 0 && (
        <div className="member-empty">
          <Icon name="ticket" />
          <h3>{filtered ? "No bookings match" : "No bookings yet"}</h3>
          {filtered ? (
            <button
              type="button"
              className="button button-outline button-small"
              onClick={() =>
                change(
                  {
                    bookingsStatus: undefined,
                    bookingsSearch: undefined,
                    bookingsPage: undefined,
                  },
                  false,
                )
              }
            >
              Show all bookings
            </button>
          ) : (
            <Link className="button button-accent button-small" href="/events">
              Browse events
            </Link>
          )}
        </div>
      )}
      {data && data.total > data.pageSize && (
        <CollectionPagination
          {...data}
          noun="bookings"
          onPage={(next) => change({ bookingsPage: next }, false)}
        />
      )}
    </section>
  );
}

export function MemberBookings() {
  const query = useSearchParams();
  const eventId = query.get("event");
  const invitation = query.get("invitation");
  if (eventId && invitation)
    return (
      <section className="member-card member-booking-detail">
        <GuestEvent eventId={eventId} id={invitation} embedded />
      </section>
    );
  return (
    <div className="member-stack">
      <MemberInvitations />
      <MemberRegistrations />
    </div>
  );
}
