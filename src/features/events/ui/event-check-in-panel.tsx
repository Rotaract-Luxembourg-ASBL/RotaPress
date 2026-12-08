"use client";

import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/ui/api";
import { CollectionToolbar, FilterTabs } from "@/ui/collection";
import { Icon } from "@/ui/icon";
import { Loading, Notice } from "@/ui/primitives";
import type { CheckInAttendee, CheckInScanned } from "../check_in_schemas";
import { markArrival, searchKey, useCheckInList } from "./use-check-in";

type Show = "all" | "waiting" | "arrived";

function clock(value: string | Date, timeZone: string) {
  return new Date(value).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

/**
 * The door list for one event: who is expected, who has arrived, one tap to
 * check someone in and one to undo it. Built for a phone held at the door.
 */
export function EventCheckInPanel({
  eventId,
  timeZone,
  active,
  attendeeId,
  closed,
  onCloseAttendee,
}: {
  eventId: string;
  timeZone: string;
  active: boolean;
  /** A booking opened from its QR code. */
  attendeeId?: string;
  /** Archived and cancelled events keep their list but take no check-ins. */
  closed?: "archived" | "cancelled";
  onCloseAttendee: () => void;
}) {
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [serverSearch, setServerSearch] = useState("");
  const list = useCheckInList(eventId, active, serverSearch, attendeeId);
  // Each person's own request; tapping the next person need not wait.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string>();
  const [announcement, setAnnouncement] = useState("");
  const limited = Boolean(list.data?.limited);
  // A very long list returns its first part; the server searches the rest.
  useEffect(() => {
    if (!limited && !serverSearch) return;
    const timer = window.setTimeout(() => setServerSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [limited, query, serverSearch]);

  const attendees = useMemo(() => list.data?.attendees ?? [], [list.data]);
  const visible = useMemo(() => {
    const words = searchKey(query.trim()).split(/\s+/).filter(Boolean);
    return attendees.filter((person) => {
      if (show === "waiting" && person.arrivedAt) return false;
      if (show === "arrived" && !person.arrivedAt) return false;
      const haystack = searchKey(`${person.name} ${person.email}`);
      return words.every((word) => haystack.includes(word));
    });
  }, [attendees, query, show]);
  const scanned = attendeeId ? list.data?.scanned : undefined;
  const onMark = closed ? undefined : mark;

  async function mark(person: CheckInAttendee, arrived: boolean) {
    setPending((current) => new Set(current).add(person.id));
    setProblem(undefined);
    try {
      const marked = await markArrival(eventId, person.id, arrived);
      list.apply(marked);
      setAnnouncement(
        arrived
          ? `${person.name} is checked in.`
          : `${person.name} is no longer checked in.`,
      );
    } catch (cause) {
      setProblem(`${person.name}: ${errorMessage(cause)}`);
      void list.refresh();
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(person.id);
        return next;
      });
    }
  }

  if (!list.data)
    return list.error ? (
      <Notice>
        {list.error}{" "}
        <button className="inline-button" onClick={() => void list.refresh()}>
          Try again
        </button>
      </Notice>
    ) : (
      <Loading />
    );
  const { expected, arrived } = list.data;
  const waiting = attendees.filter((person) => !person.arrivedAt).length;
  return (
    <div className="check-in">
      <section className="check-in-count" aria-label="Arrivals">
        <p>
          <strong>{arrived}</strong> of {expected} arrived
        </p>
        <span className="check-in-bar" aria-hidden="true">
          <span
            style={{
              width: `${expected ? Math.round((arrived / expected) * 100) : 0}%`,
            }}
          />
        </span>
        <span
          className={list.error ? "check-in-updated is-stale" : "check-in-updated"}
        >
          {list.error
            ? `Not updated since ${list.checkedAt ? clock(list.checkedAt, timeZone) : "opening"}. Trying again…`
            : list.checkedAt && `Updated ${clock(list.checkedAt, timeZone)}`}
        </span>
      </section>
      <p className="check-in-announce" role="status">
        {announcement}
      </p>
      {problem && <Notice>{problem}</Notice>}
      {closed && (
        <Notice kind="info">This event is {closed}, so check-in is closed.</Notice>
      )}
      {attendeeId && (
        <section className="check-in-scanned" aria-label="Scanned booking">
          {scanned === undefined ? (
            <Loading />
          ) : (
            <ScannedBooking
              scanned={scanned}
              timeZone={timeZone}
              pending={Boolean(scanned && pending.has(scanned.attendee.id))}
              onMark={onMark}
            />
          )}
          <button
            type="button"
            className="button button-outline"
            onClick={onCloseAttendee}
          >
            Back to the list
          </button>
        </section>
      )}
      {!attendeeId && (
        <>
          <CollectionToolbar
            searchLabel="Find a name"
            query={query}
            onQuery={setQuery}
          />
          <FilterTabs
            label="Show"
            value={show}
            onChange={setShow}
            options={[
              { value: "all", label: "Everyone", count: attendees.length },
              { value: "waiting", label: "Not arrived", count: waiting },
              {
                value: "arrived",
                label: "Arrived",
                count: attendees.length - waiting,
              },
            ]}
          />
          {visible.length ? (
            <ul className="check-in-list" aria-label="Bookings">
              {visible.map((person) => (
                <AttendeeRow
                  key={person.id}
                  person={person}
                  timeZone={timeZone}
                  pending={pending.has(person.id)}
                  onMark={onMark}
                />
              ))}
            </ul>
          ) : (
            <div className="check-in-empty">
              <p>
                {!expected
                  ? "No confirmed bookings yet."
                  : query.trim()
                    ? `No one matches “${query.trim()}”.`
                    : show === "arrived"
                      ? "No one has arrived yet."
                      : "Everyone has arrived."}
              </p>
              {(query.trim() || show !== "all") && Boolean(expected) && (
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => {
                    setQuery("");
                    setShow("all");
                  }}
                >
                  Show everyone
                </button>
              )}
            </div>
          )}
          {limited && (
            <p className="muted small">
              Showing the first {attendees.length}. Search to find anyone else.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** The person a QR code opened; a cancelled booking only says why it cannot check in. */
function ScannedBooking({
  scanned,
  timeZone,
  pending,
  onMark,
}: {
  scanned: CheckInScanned | null;
  timeZone: string;
  pending: boolean;
  onMark?: (person: CheckInAttendee, arrived: boolean) => void;
}) {
  if (!scanned)
    return (
      <p className="check-in-scanned-missing">
        <Icon name="alert" />
        This booking is unavailable.
      </p>
    );
  const { attendee, cancelled } = scanned;
  return (
    <>
      {cancelled && !attendee.arrivedAt ? (
        <p className="check-in-scanned-person">
          <strong>{attendee.name}</strong>
        </p>
      ) : (
        // An arrival recorded before a cancellation can still be undone.
        <AttendeeRow
          person={attendee}
          timeZone={timeZone}
          pending={pending}
          onMark={onMark}
          large
        />
      )}
      {cancelled && (
        <p className="check-in-scanned-missing">
          <Icon name="alert" />
          This booking is cancelled, so it cannot be checked in.
        </p>
      )}
    </>
  );
}

function AttendeeRow({
  person,
  timeZone,
  pending,
  onMark,
  large = false,
}: {
  person: CheckInAttendee;
  timeZone: string;
  pending: boolean;
  /** Left out when the event takes no check-ins. */
  onMark?: (person: CheckInAttendee, arrived: boolean) => void;
  large?: boolean;
}) {
  const Tag = large ? "div" : "li";
  return (
    <Tag
      className={`check-in-row${person.arrivedAt ? " is-arrived" : ""}${large ? " is-large" : ""}`}
    >
      <span className="check-in-person">
        <strong>{person.name}</strong>
        {person.arrivedAt ? (
          <span className="check-in-state">
            <Icon name="check" />
            Arrived {clock(person.arrivedAt, timeZone)}
            {person.arrivedBy && ` · ${person.arrivedBy}`}
          </span>
        ) : (
          <span>{person.email}</span>
        )}
      </span>
      {!onMark ? null : person.arrivedAt ? (
        <button
          type="button"
          className="button button-outline check-in-action"
          disabled={pending}
          aria-label={`Undo check-in for ${person.name}`}
          onClick={() => onMark(person, false)}
        >
          <Icon name="undo" />
          {pending ? "Undoing…" : "Undo"}
        </button>
      ) : (
        <button
          type="button"
          className="button button-accent check-in-action"
          disabled={pending}
          aria-label={`Check in ${person.name}`}
          onClick={() => onMark(person, true)}
        >
          {pending ? "Checking in…" : "Check in"}
        </button>
      )}
    </Tag>
  );
}
