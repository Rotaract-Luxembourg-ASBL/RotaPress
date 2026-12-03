"use client";

import { useEffect, useRef } from "react";
import { useResource } from "@/ui/api";
import { StatusBadge, SummaryStats } from "@/ui/collection";
import { Icon } from "@/ui/icon";
import { Notice } from "@/ui/primitives";
import type { EventDraft } from "../event_schemas";
import type { EventReadiness } from "../event_readiness";
import type { RegistrationSettingsDto } from "../registration_schemas";
import {
  eventFeaturePresentation,
  featureReadinessStatus,
} from "./event-feature-catalogue";
import { EventDateTile } from "./event-date-tile";
import {
  askToPublish,
  type EventPublishPlan,
  type EventWorkspaceData,
} from "./event-publish";
import { eventCountdown, eventWhenLine } from "./event-when";

/** Every tool waits for these while the event is a draft; Publish covers both. */
const awaitsPublication = [
  "Publish the event details.",
  "Publish the event's main page.",
];

function standing(
  event: EventDraft,
  plan: EventPublishPlan,
  workspace?: EventWorkspaceData,
) {
  if (event.archived)
    return {
      label: "Archived",
      tone: "neutral",
      line: "Kept for your records. Visitors cannot open it.",
    } as const;
  const audience = workspace?.publishedVisibility ?? event.visibility;
  if (event.cancelled)
    return {
      label: "Cancelled",
      tone: "danger",
      line: !event.published
        ? "It was never published, so visitors see nothing."
        : audience === "private"
          ? "Only your team can open it. Registration is closed."
          : "Visitors see a cancellation notice and registration is closed.",
    } as const;
  const mayPublish = event.capabilities.includes("events.publish");
  if (!event.published)
    return {
      label: "Draft",
      tone: "warning",
      line: !mayPublish
        ? `Only your team can see it. ${askToPublish(event)}`
        : workspace && !plan.landing
          ? "Only your team can see it. Add an event page to publish it."
          : "Only your team can see it until you publish.",
    } as const;
  return {
    label: "Published",
    tone: "success",
    line: `${
      audience === "public"
        ? "Listed on the website."
        : audience === "unlisted"
          ? "Anyone with the link can open it."
          : "Only your team can open it."
    }${
      plan.detailsChanged
        ? ` Saved changes to the details are not published yet.${
            mayPublish ? "" : ` ${askToPublish(event, "them")}`
          }`
        : ""
    }`,
  } as const;
}

function registrationState(readiness?: EventReadiness) {
  if (!readiness) return { value: "…", hint: "Checking" };
  const { registration } = readiness;
  const waiting = registration.reasons.find(
    (reason) => !awaitsPublication.includes(reason),
  );
  if (readiness.cancelled)
    return { value: "Closed", hint: "The event is cancelled." };
  if (registration.authority === "luma")
    return {
      value: "On Luma",
      hint: registration.available
        ? "The booking link is on the event page."
        : (waiting ?? "Shown once the event is published."),
    };
  if (registration.authority === "none" || !registration.formId)
    return { value: "Not set up", hint: "Choose the questions to ask." };
  if (registration.full)
    return { value: "Full", hint: "Every place is taken." };
  if (!registration.open)
    return { value: "Closed", hint: "Open it when you are ready." };
  return {
    value: "Open",
    hint: registration.available
      ? "Visitors can sign up."
      : (waiting ?? "Visitors can sign up once the event is published."),
  };
}

/** The event at a glance: when, who can see it, the numbers and what is left to do. */
export function EventOverview({
  event,
  workspace,
  readiness,
  readinessError,
  plan,
  active,
  onOpen,
}: {
  event: EventDraft;
  workspace?: EventWorkspaceData;
  readiness?: EventReadiness;
  readinessError?: string;
  plan: EventPublishPlan;
  active: boolean;
  onOpen: (section: string) => void;
}) {
  const enabled = (key: string) =>
    Boolean(
      workspace?.modules.some(
        (module) => module.key === key && module.state === "enabled",
      ),
    );
  // Booking numbers are for people who may see the responses.
  const numbers = useResource<RegistrationSettingsDto>(
    enabled("registration") &&
      event.capabilities.includes("events.responses.manage")
      ? `/api/admin/events/${event.id}/registration`
      : null,
  );
  const refreshNumbers = numbers.refresh;
  // The first load comes from useResource; refresh on return, focus or a new version.
  const mounted = useRef(false);
  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (!active) return;
    if (!first) refreshNumbers();
    const events = ["focus", "event-registration-updated"];
    for (const name of events) window.addEventListener(name, refreshNumbers);
    return () => {
      for (const name of events)
        window.removeEventListener(name, refreshNumbers);
    };
  }, [active, refreshNumbers, event.version]);

  const now = new Date();
  const state = standing(event, plan, workspace);
  const over = event.archived || event.cancelled;
  const countdown = over ? null : eventCountdown(event, now);
  const audience = workspace?.publishedVisibility;
  const publicHref =
    event.published && !event.archived && plan.live && audience !== "private"
      ? `/events/${event.slug}/${plan.live.locale}/website`
      : null;
  const canEdit = event.capabilities.includes("events.edit") && !over;

  const tiles = [];
  if (enabled("registration")) {
    if (numbers.data && numbers.data.authority === "native")
      tiles.push({
        label: "Registered",
        value: numbers.data.confirmedCount,
        hint:
          numbers.data.capacity === null
            ? "No limit on places"
            : `${Math.max(numbers.data.capacity - numbers.data.confirmedCount, 0)} of ${numbers.data.capacity} places left`,
        icon: "members" as const,
        onClick: () => onOpen("participation"),
      });
    tiles.push({
      label: "Registration",
      ...registrationState(readiness),
      icon: "ticket" as const,
      onClick: () => onOpen("participation"),
    });
  }
  if (enabled("forms") && readiness && readiness.forms.publishedCount > 0)
    tiles.push({
      label: "Forms",
      value: readiness.forms.publishedCount,
      hint: "Published for visitors",
      icon: "forms" as const,
      onClick: () => onOpen("participation"),
    });
  if (plan.landing)
    tiles.push({
      label: "Event page",
      value: !plan.live
        ? "Draft"
        : plan.pageChanged
          ? "Changes saved"
          : "Published",
      hint: !plan.live
        ? "Not published yet."
        : plan.pageChanged
          ? "Publish them from the page."
          : "Visitors see the latest page.",
      icon: "website" as const,
      onClick: () => onOpen("website"),
    });

  const tools = (readiness?.modules ?? [])
    .filter((module) => module.state !== "disabled")
    .map((module) => {
      const feature = eventFeaturePresentation[module.key];
      const status = featureReadinessStatus(
        module.key,
        module.state,
        readiness,
      );
      // The first Publish sends the details and the main page out together.
      const covered = awaitsPublication.slice(
        0,
        plan.first && plan.landing ? 2 : 1,
      );
      const reason = status.reasons.find((item) => !covered.includes(item));
      const waits = status.tone === "attention" && !reason;
      return {
        key: module.key,
        feature,
        // A tool that only waits for Publish is ready when Publish is on screen.
        todo: status.tone === "attention" && Boolean(reason),
        waits,
        label: waits
          ? plan.canPublish
            ? "Ready"
            : "Not published yet"
          : status.label,
        reason,
        mayOpen:
          (module.key !== "portal" ||
            event.capabilities.includes("events.guests.manage")) &&
          (module.key !== "prizes" ||
            event.capabilities.includes("events.edit")),
      };
    });
  const todo = tools.filter((tool) => tool.todo);
  const ready = tools.filter((tool) => !tool.todo);

  return (
    <div className="event-overview">
      <section className="panel event-overview-summary" aria-label="Summary">
        <EventDateTile event={event} over={over || !countdown} />
        <div className="event-overview-when">
          <p className="event-overview-line">
            <span>
              <time dateTime={event.startsAt}>{eventWhenLine(event, now)}</time>
              {event.venue && ` · ${event.venue}`}
            </span>
            {countdown && (
              <span className="event-row-countdown">{countdown}</span>
            )}
          </p>
          <p className="event-overview-standing">
            <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
            <span>{state.line}</span>
          </p>
        </div>
        <div className="event-overview-actions">
          {publicHref && (
            <a
              className="button button-outline"
              href={publicHref}
              target="_blank"
              rel="noreferrer"
            >
              View event page
              <Icon name="external" width="16" height="16" />
            </a>
          )}
          {canEdit && (
            <button
              type="button"
              className="button button-outline"
              onClick={() => onOpen("details")}
            >
              Edit details
            </button>
          )}
        </div>
      </section>
      {tiles.length > 0 && <SummaryStats label="Event numbers" items={tiles} />}
      {/* A cancelled or archived event has nothing left to set up. */}
      {!over && (
        <section
          className="panel event-overview-tools"
          aria-label="Event readiness"
        >
          {readinessError ? (
            <Notice>
              What is left to do could not be checked. {readinessError}
            </Notice>
          ) : !readiness ? (
            <p className="field-help" role="status">
              Checking what is left to do…
            </p>
          ) : !tools.length ? (
            <div className="event-overview-empty">
              <p>
                This event has no page or sign-up yet. Add the tools it needs.
              </p>
              <button
                type="button"
                className="button button-outline"
                onClick={() => onOpen("features")}
              >
                Add tools
              </button>
            </div>
          ) : (
            <>
              <h3>
                {todo.length
                  ? "Still to do"
                  : plan.canPublish
                    ? "Ready to publish"
                    : tools.some((tool) => tool.waits)
                      ? "Waiting to be published"
                      : "Nothing left to set up"}
              </h3>
              {todo.length > 0 && (
                <ul className="event-overview-todo">
                  {todo.map((tool) => (
                    <li key={tool.key}>
                      <Icon name={tool.feature.icon} />
                      <div>
                        <strong>{tool.feature.label}</strong>
                        <span>{tool.reason}</span>
                      </div>
                      {tool.mayOpen && (
                        <button
                          type="button"
                          className="button button-outline"
                          onClick={() => onOpen(tool.feature.section)}
                          aria-label={`Review ${tool.feature.label.toLowerCase()}`}
                        >
                          Open
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {todo.length > 0 && ready.length > 0 && (
                <p className="event-overview-label">Ready</p>
              )}
              {ready.length > 0 && (
                <ul className="event-overview-ready" aria-label="Ready">
                  {ready.map((tool) => {
                    const content = (
                      <>
                        <Icon name={tool.feature.icon} width="16" height="16" />
                        <strong>{tool.feature.label}</strong>
                        <span>{tool.label}</span>
                      </>
                    );
                    return (
                      <li key={tool.key}>
                        {tool.mayOpen ? (
                          <button
                            type="button"
                            onClick={() => onOpen(tool.feature.section)}
                            aria-label={`Review ${tool.feature.label.toLowerCase()}: ${tool.label}`}
                          >
                            {content}
                          </button>
                        ) : (
                          <span>{content}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
