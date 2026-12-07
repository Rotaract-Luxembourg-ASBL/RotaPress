"use client";

import { useEffect, useMemo, useState } from "react";
import type { PageCollection } from "@/features/cms/cms_workspace_schemas";
import type { FormCollection } from "@/features/forms/form_collection";
import type { InboxPage } from "@/features/forms/inbox_schemas";
import type { EventCollection } from "@/features/events/event_collection";
import type { CalendarActivityCollection } from "@/features/calendar/calendar_collection";
import type { RegistrationSettingsDto } from "@/features/events/registration_schemas";
import type { UpdateWorkspace } from "@/core/installation/UpdateService";
import type { BackupWorkspace } from "@/core/installation/BackupService";
import type { OverviewTrendsDto } from "@/features/overview/overview_trends";
import { request, useResource } from "./api";
import { useCurrentUser } from "./admin-shell";
import type { PendingMember } from "./overview-model";

/**
 * Reuses the authorized workspace reads; this is not a separate analytics
 * source. Each read happens only when the person's capabilities allow it, and
 * the server checks the same capabilities again.
 */
export function useOverviewData() {
  const { capabilities, features } = useCurrentUser();
  const can = (capability: string) => capabilities.includes(capability);
  const access = {
    responses:
      features.forms &&
      (can("submissions.read") || can("events.responses.access")),
    members: can("members.review") || can("members.manage"),
    website: can("cms.edit"),
    forms: features.forms && can("forms.edit"),
    events: features.events && can("events.access"),
    /**
     * Club-wide event managers read every event's sign-ups; event team members
     * with response access read those of their own events (the server refuses
     * the others, which are then left out).
     */
    signUps:
      features.events &&
      (can("events.manage") || can("events.responses.access")),
    createEvents: features.events && can("events.create"),
    calendar: features.calendar && can("calendar.manage"),
    settings: can("settings.manage"),
  };
  const responses = useResource<InboxPage>(
    access.responses ? "/api/admin/inbox" : null,
  );
  const members = useResource<{
    members: PendingMember[];
    counts: { pending: number };
  }>(access.members ? "/api/admin/members?status=pending&pageSize=5" : null);
  const pages = useResource<PageCollection>(
    access.website ? "/api/admin/cms/pages?locale=en&pageSize=25" : null,
  );
  const site = useResource<{ published: unknown }>(
    access.website ? "/api/admin/cms/site?locale=en" : null,
  );
  const forms = useResource<FormCollection>(
    access.forms ? "/api/admin/forms" : null,
  );
  const events = useResource<EventCollection>(
    access.events
      ? "/api/admin/events?status=active&timing=upcoming&sort=starts&pageSize=5"
      : null,
  );
  const eventDrafts = useResource<EventCollection>(
    access.events
      ? "/api/admin/events?status=draft&timing=upcoming&sort=starts&pageSize=3"
      : null,
  );
  const activities = useResource<CalendarActivityCollection>(
    access.calendar ? "/api/admin/calendar/schedules?pageSize=1" : null,
  );
  const updates = useResource<UpdateWorkspace>(
    access.settings ? "/api/admin/settings/updates" : null,
  );
  const backups = useResource<BackupWorkspace>(
    access.settings ? "/api/admin/settings/backup" : null,
  );
  /** The server leaves out each part the person may not read. */
  const trends = useResource<OverviewTrendsDto>("/api/admin/overview");
  const upcoming = useMemo(
    () => (access.events ? events.data?.events : undefined) ?? [],
    [access.events, events.data],
  );
  const signUps = useSignUps(
    access.signUps ? upcoming.map((event) => event.id) : [],
  );
  return {
    access,
    responses,
    members,
    pages,
    site,
    forms,
    events,
    eventDrafts,
    activities,
    updates,
    backups,
    trends,
    upcoming,
    signUps,
  };
}

/** Sign-up totals for the shown upcoming events, read from each event's own registration settings. */
function useSignUps(ids: string[]) {
  const key = ids.join(",");
  const [result, setResult] = useState<{
    key: string;
    values: Map<string, RegistrationSettingsDto>;
  }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    void Promise.allSettled(
      key
        .split(",")
        .map((id) =>
          request<RegistrationSettingsDto>(
            `/api/admin/events/${id}/registration`,
          ).then((value) => [id, value] as const),
        ),
    ).then((settled) => {
      if (!active) return;
      setResult({
        key,
        values: new Map(
          settled.flatMap((item) =>
            item.status === "fulfilled" ? [item.value] : [],
          ),
        ),
      });
    });
    return () => {
      active = false;
    };
  }, [key]);
  return result?.key === key ? result.values : undefined;
}

export type OverviewData = ReturnType<typeof useOverviewData>;
export type OverviewSource = {
  data?: unknown;
  error?: string;
  refresh: () => void;
};
