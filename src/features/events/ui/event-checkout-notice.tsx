"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useResource } from "@/ui/api";
import { useCurrentUser } from "@/ui/admin-shell";
import { Notice } from "@/ui/primitives";
import type { EventReadiness } from "../event_readiness";

// Reasons EventReadinessService gives for a Luma registration that is not live.
const lumaOff = "Turn on Luma in Settings → Luma.";
const linkUnpublished = "Publish this event's Luma registration link.";

type Blocker = {
  text: string;
  action?: string;
  section?: string;
  href?: string;
};

/** The first thing that keeps package checkout off, in the order it is fixed. */
function firstBlocker(
  readiness: EventReadiness,
  mayConfigureLuma: boolean,
): Blocker {
  const { registration } = readiness;
  if (readiness.cancelled || readiness.archived)
    return { text: "Checkout is closed for this event." };
  if (
    !readiness.modules.some(
      (module) => module.key === "registration" && module.state === "enabled",
    )
  )
    return {
      text: "Checkout needs the Registration tool.",
      action: "Add features",
      section: "features",
    };
  if (registration.authority !== "luma")
    return {
      text: "Checkout needs this event's registration to run on Luma.",
      action: "Choose Luma",
      section: "participation",
    };
  if (registration.reasons.includes(lumaOff))
    return mayConfigureLuma
      ? {
          text: "Checkout needs Luma turned on for the club.",
          action: "Luma settings",
          href: "/admin/integrations/luma",
        }
      : { text: "Checkout needs Luma. Ask an administrator to turn it on." };
  if (registration.reasons.includes(linkUnpublished))
    return {
      text: "Checkout needs this event's Luma link to be published.",
      action: "Publish the link",
      section: "participation",
    };
  if (!registration.open)
    return {
      text: "Checkout needs registration to be open.",
      action: "Open registration",
      section: "participation",
    };
  return { text: "Checkout is not available yet." };
}

/** Why Luma checkout is off for this event, with the place to change it. */
export function EventCheckoutNotice({
  eventId,
  active,
  onOpen,
}: {
  eventId: string;
  active: boolean;
  onOpen?: (section: string) => void;
}) {
  const { capabilities } = useCurrentUser();
  const readiness = useResource<EventReadiness>(
    `/api/admin/events/${eventId}/readiness`,
  );
  const refresh = readiness.refresh;
  // The first load comes from useResource; refresh on return to the tab or window.
  const mounted = useRef(false);
  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (!active) return;
    if (!first) refresh();
    const events = ["focus", "event-registration-updated"];
    for (const name of events) window.addEventListener(name, refresh);
    return () => {
      for (const name of events) window.removeEventListener(name, refresh);
    };
  }, [active, refresh]);
  if (!readiness.data) return null;
  const blocker = firstBlocker(
    readiness.data,
    capabilities.includes("integrations.manage"),
  );
  const section = blocker.section;
  return (
    <Notice kind="info">
      {blocker.text}{" "}
      {section && onOpen ? (
        <button
          type="button"
          className="inline-button"
          onClick={() => onOpen(section)}
        >
          {blocker.action}
        </button>
      ) : blocker.href ? (
        <Link className="text-link" href={blocker.href}>
          {blocker.action}
        </Link>
      ) : null}
    </Notice>
  );
}
