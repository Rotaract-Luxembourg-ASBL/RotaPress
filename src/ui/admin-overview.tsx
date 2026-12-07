"use client";

import { useSyncExternalStore } from "react";
import { PageHeading } from "./primitives";
import { useOverviewData } from "./overview-data";
import {
  OverviewActivity,
  OverviewComingUp,
  OverviewStatus,
  OverviewTodo,
} from "./overview-workspaces";

export function AdminOverview() {
  const data = useOverviewData();
  const today = useToday();
  return (
    <div className="overview">
      <PageHeading title="Overview" description={today} />
      <OverviewStatus data={data} />
      <div className="overview-grid">
        <OverviewTodo data={data} />
        <OverviewComingUp data={data} />
        <OverviewActivity data={data} />
      </div>
    </div>
  );
}

/** "Monday 7 December" on this device; the server's HTML leaves it out. */
function useToday() {
  return useSyncExternalStore(
    noChanges,
    () =>
      new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(new Date()),
    () => undefined,
  );
}

function noChanges() {
  return () => {};
}
