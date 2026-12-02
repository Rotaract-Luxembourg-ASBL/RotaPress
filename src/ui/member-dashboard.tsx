"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { PublicOrganization } from "@/core/organization/organization_schemas";
import type { AccountWorkspace } from "@/features/members/profile_schemas";
import { CalendarView } from "@/features/calendar/ui/calendar-view";
import { CalendarSubscriptionsPanel } from "@/features/calendar/ui/calendar-subscriptions";
import { type CurrentUser, useResource } from "./api";
import { mayDiscard } from "./confirm";
import { Icon, type IconName } from "./icon";
import { Loading, Notice } from "./primitives";
import { SignOutButton } from "./sign-out-button";
import { MemberBookings } from "./member-bookings";
import { MemberHome } from "./member-home";
import { MembershipChip, MembershipStatusCard } from "./member-membership";
import { MemberProfileEditor } from "./member-profile";
import { MemberForms } from "./member-sections";

const areas = {
  overview: { label: "Overview", icon: "overview", href: "/membership" },
  bookings: {
    label: "Bookings",
    icon: "ticket",
    href: "/membership?tab=bookings",
  },
  forms: { label: "Forms", icon: "forms", href: "/membership?tab=forms" },
  details: {
    label: "My details",
    icon: "user",
    href: "/membership?tab=details",
  },
} satisfies Record<string, { label: string; icon: IconName; href: string }>;
type Area = keyof typeof areas;
type View = Area | "calendar";

/** Older links (tab=responses, tab=profile) keep working. */
function viewFor(tab: string | null): View {
  if (tab === "bookings" || tab === "forms" || tab === "calendar") return tab;
  if (tab === "responses") return "forms";
  if (tab === "profile" || tab === "details") return "details";
  return "overview";
}

/** Profile edits survive portal, header and footer links, sign-out and reloads. */
function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    let skipUnload = false;
    let resetUnload: number | undefined;
    function warn(event: BeforeUnloadEvent) {
      if (skipUnload) skipUnload = false;
      else if (dirty) event.preventDefault();
    }
    function leave(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a");
      const signingOut = target.closest("[data-member-signout] button");
      if (
        !signingOut &&
        (!link ||
          link.target === "_blank" ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0)
      )
        return;
      if (
        !signingOut &&
        link &&
        link.origin === location.origin &&
        link.pathname === location.pathname &&
        link.search === location.search
      ) {
        if (link.href === location.href) event.preventDefault();
        return;
      }
      if (!dirty) return;
      if (!mayDiscard(true)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // A native link must not ask again during its default navigation.
      // Expire approval if a client transition or sign-out fails instead.
      skipUnload = true;
      window.clearTimeout(resetUnload);
      resetUnload = window.setTimeout(() => {
        skipUnload = false;
      }, 0);
    }
    document.addEventListener("click", leave, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("click", leave, true);
      window.removeEventListener("beforeunload", warn);
      window.clearTimeout(resetUnload);
    };
  }, [dirty]);
}

function MemberCalendar({ timezone }: { timezone: string }) {
  const query = useSearchParams();
  const subscriptions = query.get("view") === "subscriptions";
  return (
    <section className="member-card member-calendar">
      <nav className="member-section-tabs" aria-label="Your calendar">
        <Link
          href="/membership?tab=calendar"
          aria-current={!subscriptions ? "page" : undefined}
        >
          Activities
        </Link>
        <Link
          href="/membership?tab=calendar&view=subscriptions"
          aria-current={subscriptions ? "page" : undefined}
        >
          Email & reminders
        </Link>
      </nav>
      {subscriptions ? (
        <CalendarSubscriptionsPanel />
      ) : (
        <CalendarView
          key={query.get("date") ?? "calendar"}
          timezone={timezone}
          initialDate={query.get("date") ?? undefined}
          subscriptionsHref="/membership?tab=calendar&view=subscriptions"
        />
      )}
    </section>
  );
}

export function MemberDashboard({
  me,
  club,
  onMembershipChanged,
}: {
  me: CurrentUser;
  club?: PublicOrganization | null;
  onMembershipChanged: () => void;
}) {
  const query = useSearchParams();
  const view = viewFor(query.get("tab"));
  const area: Area = view === "calendar" ? "overview" : view;
  const [dirty, setDirty] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(view);
  const account = useResource<AccountWorkspace>("/api/account");
  const timezone = club?.timezone ?? "UTC";
  const name = (
    account.data?.profile.displayName ||
    me.actor?.name ||
    ""
  ).split(/\s+/)[0];
  const available = (id: Area) => id !== "bookings" || me.features.events;
  const unavailable =
    !available(area) || (view === "calendar" && !me.features.calendar);
  useEffect(() => {
    if (previous.current !== view) heading.current?.focus();
    previous.current = view;
  }, [view]);
  useLeaveWarning(dirty);
  const title =
    view === "overview"
      ? `Hello${name ? `, ${name}` : ""}`
      : view === "calendar"
        ? "Calendar"
        : areas[view].label;
  return (
    <div className="member-portal">
      <main id="main-content" className="member-main content-width">
        <header className="member-top">
          <div className="member-greeting">
            <h1 ref={heading} tabIndex={-1} data-private={view === "overview" || undefined}>
              {title}
            </h1>
            {view === "overview" && <MembershipChip me={me} />}
          </div>
          <div className="member-top-actions">
            {me.capabilities.length > 0 && (
              <Link className="member-quiet-link" href="/admin">
                <Icon name="controls" width={16} height={16} />
                Administration
              </Link>
            )}
            <div className="member-signout" data-member-signout>
              <SignOutButton />
            </div>
          </div>
        </header>
        <nav aria-label="Member account" className="member-tabs">
          {(Object.keys(areas) as Area[]).filter(available).map((id) => (
            <Link
              key={id}
              href={areas[id].href}
              aria-current={area === id ? "page" : undefined}
            >
              <Icon name={areas[id].icon} aria-hidden="true" />
              <span>{areas[id].label}</span>
            </Link>
          ))}
        </nav>
        {account.error && (view === "overview" || view === "details") && (
          <Notice>
            Your account could not be loaded. {account.error}{" "}
            <button className="inline-button" onClick={account.refresh}>
              Try again
            </button>
          </Notice>
        )}
        {unavailable ? (
          <section className="member-card member-empty">
            <Icon name="archive" />
            <h2>This area is turned off</h2>
            <p>The club has paused it. Your saved records are kept.</p>
            <Link className="button button-outline button-small" href="/membership">
              Back to Overview
            </Link>
          </section>
        ) : view === "overview" ? (
          <MemberHome
            me={me}
            timezone={timezone}
            onMembershipChanged={onMembershipChanged}
          />
        ) : view === "calendar" ? (
          <MemberCalendar timezone={timezone} />
        ) : view === "bookings" ? (
          <MemberBookings />
        ) : view === "forms" ? (
          <MemberForms />
        ) : (
          <div className="member-stack">
            <MembershipStatusCard
              me={me}
              onChanged={onMembershipChanged}
              full
            />
            {account.data ? (
              <MemberProfileEditor
                initial={account.data}
                onSaved={account.refresh}
                onDirty={setDirty}
              />
            ) : (
              !account.error && <Loading />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
