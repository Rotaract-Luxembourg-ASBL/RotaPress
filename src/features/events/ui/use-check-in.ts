"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, request } from "@/ui/api";
import type {
  CheckInList,
  CheckInMarked,
  CheckInUnchanged,
} from "../check_in_schemas";

/** How often an open check-in list asks for changes from another door. */
const pollMilliseconds = 4000;

/**
 * The door list, refreshed while it is on screen. A poll sends the last
 * revision and gets "unchanged" back when nothing moved; a poll that was under
 * way while this phone marked someone is dropped so it cannot undo the mark.
 */
export function useCheckInList(
  eventId: string,
  active: boolean,
  search: string,
  /** A scanned booking: the answer always includes it, even past the list limit. */
  attendee?: string,
) {
  const [data, setData] = useState<CheckInList>();
  const [error, setError] = useState<string>();
  const [checkedAt, setCheckedAt] = useState<Date>();
  const revision = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  const inFlight = useRef<string | undefined>(undefined);

  const load = useCallback(async () => {
    const key = `${eventId}:${attendee ?? ""}:${search}`;
    if (inFlight.current === key) return;
    inFlight.current = key;
    const started = generation.current;
    const query = new URLSearchParams();
    if (revision.current) query.set("since", revision.current);
    if (search) query.set("search", search);
    if (attendee) query.set("attendee", attendee);
    try {
      const result = await request<CheckInList | CheckInUnchanged>(
        `/api/admin/events/${eventId}/check-in?${query}`,
      );
      if (started !== generation.current) return;
      revision.current = result.revision;
      if (!result.unchanged) setData(result);
      setError(undefined);
      setCheckedAt(new Date());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      if (inFlight.current === key) inFlight.current = undefined;
    }
  }, [eventId, search, attendee]);

  // A list asked for under another search, scan or event must not land after this one.
  useEffect(() => {
    generation.current += 1;
  }, [eventId, search, attendee]);

  useEffect(() => {
    if (!active) return;
    const poll = () => {
      if (document.visibilityState === "visible") void load();
    };
    poll();
    const timer = window.setInterval(poll, pollMilliseconds);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("focus", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("focus", poll);
    };
  }, [active, load]);

  /** Takes a mark's answer as the newest state of that person and the counts. */
  const apply = useCallback((marked: CheckInMarked) => {
    generation.current += 1;
    revision.current = undefined;
    setData((current) =>
      current
        ? {
            ...current,
            expected: marked.expected,
            arrived: marked.arrived,
            attendees: current.attendees.map((person) =>
              person.id === marked.attendee.id ? marked.attendee : person,
            ),
            scanned:
              current.scanned?.attendee.id === marked.attendee.id
                ? { ...current.scanned, attendee: marked.attendee }
                : current.scanned,
          }
        : current,
    );
  }, []);

  return { data, error, checkedAt, apply, refresh: load };
}

export async function markArrival(
  eventId: string,
  registrationId: string,
  arrived: boolean,
) {
  return request<CheckInMarked>(
    `/api/admin/events/${eventId}/check-in/${registrationId}`,
    { method: "POST", body: JSON.stringify({ arrived }) },
  );
}

/** Case- and accent-insensitive, so "muller" finds "Müller". */
export function searchKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}
