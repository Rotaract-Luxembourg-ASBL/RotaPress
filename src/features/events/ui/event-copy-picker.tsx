"use client";
import { useState } from "react";
import { useResource } from "@/ui/api";
import { CollectionPagination } from "@/ui/collection-pagination";
import { Loading, Notice } from "@/ui/primitives";
import type { EventCollection } from "../event_collection";
import { EventDateTile } from "./event-date-tile";
import { eventWhenLine } from "./event-when";

/** Search and pick the event a new one starts from. */
export function EventCopyPicker({
  value,
  problem,
  onChange,
}: {
  value: string;
  problem?: string;
  onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, refresh } = useResource<EventCollection>(
    `/api/admin/events?${new URLSearchParams({ status: "active", sort: "latest", pageSize: "5", page: String(page), search })}`,
  );
  return (
    <fieldset className="event-copy">
      <legend>Event to copy</legend>
      <input
        type="search"
        aria-label="Find an event to copy"
        placeholder="Find an event to copy…"
        data-field="copy"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />
      {problem && (
        <span className="event-create-problem" role="alert">
          {problem}
        </span>
      )}
      {error && (
        <Notice>
          {error}{" "}
          <button type="button" className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      <div className="event-copy-options">
        {data?.events.map((event) => (
          <label key={event.id}>
            <input
              type="radio"
              name="event-copy-source"
              aria-label={event.title}
              checked={value === event.id}
              onChange={() => onChange(event.id)}
            />
            <EventDateTile event={event} />
            <span>
              <strong>{event.title}</strong>
              <small>{eventWhenLine(event)}</small>
            </span>
          </label>
        ))}
      </div>
      {data?.total === 0 && (
        <p className="field-help">No events match this search.</p>
      )}
      {data && data.total > data.pageSize && (
        <CollectionPagination {...data} noun="events" onPage={setPage} />
      )}
    </fieldset>
  );
}
