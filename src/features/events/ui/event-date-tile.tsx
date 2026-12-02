import { Icon } from "@/ui/icon";
import { eventDateTile } from "./event-when";

/** The start date as a small calendar leaf: month over day, in the event's time zone. */
export function EventDateTile({
  event,
  over = false,
}: {
  event: { startsAt: string; timezone: string };
  /** Past, cancelled or archived: the same leaf, without colour. */
  over?: boolean;
}) {
  const tile = eventDateTile(event);
  return (
    <span
      className={`event-date-tile${over ? " is-over" : ""}`}
      aria-hidden="true"
    >
      {tile ? (
        <>
          <span>{tile.month}</span>
          <strong>{tile.day}</strong>
        </>
      ) : (
        <Icon name="calendar" />
      )}
    </span>
  );
}
