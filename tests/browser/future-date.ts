/**
 * A `datetime-local` value some days ahead, so journeys never depend on the
 * day they run. Fixed calendar dates turned into past events and failed B01.
 */
export function futureEventTime(daysAhead: number, time = "18:00") {
  const day = new Date(Date.now() + daysAhead * 86_400_000);
  return `${day.toISOString().slice(0, 10)}T${time}`;
}
