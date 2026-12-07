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
import {
  OverviewHighlights,
  OverviewStats,
  OverviewTrend,
} from "./overview-widgets";

export function AdminOverview() {
  const data = useOverviewData();
  const today = useToday();
  return (
    <div className="overview">
      <PageHeading title="Overview" description={today} />
      <OverviewStatus data={data} />
      <OverviewStats data={data} />
      <div className="overview-grid">
        <div className="overview-column is-main">
          <OverviewTodo data={data} />
          <OverviewTrend data={data} />
          <OverviewActivity data={data} />
        </div>
        <div className="overview-column is-side">
          <OverviewComingUp data={data} />
          <OverviewHighlights data={data} />
        </div>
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
