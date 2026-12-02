"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import type { PublicOrganization } from "@/core/organization/organization_schemas";
import { type CurrentUser, useResource } from "./api";
import { Icon } from "./icon";
import { Arrow, Loading, Notice } from "./primitives";
import { MemberDashboard } from "./member-dashboard";

function Entry({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="member-portal">
      <main id="main-content" className="member-main content-width">
        <section className="member-card member-entry">
          <span className="member-entry-icon" aria-hidden="true">
            <Icon name="user" />
          </span>
          <h1>{title}</h1>
          {children}
        </section>
      </main>
    </div>
  );
}

/** The member portal at /membership; the server refuses it while the club has it off. */
export function MembershipPage({ club }: { club?: PublicOrganization | null }) {
  const { data: me, error, refresh } = useResource<CurrentUser>("/api/me");
  useEffect(() => {
    // Membership decisions made by staff show up when the member returns.
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  if (!me)
    return (
      <Entry title="Your club account">
        {error ? (
          <Notice>
            {error}{" "}
            <button className="inline-button" onClick={refresh}>
              Try again
            </button>
          </Notice>
        ) : (
          <Loading />
        )}
      </Entry>
    );
  if (!me.installed)
    return (
      <Entry title="The club is taking shape">
        <p>Member accounts open once the owner finishes setup.</p>
        <Link href="/setup" className="button button-outline">
          Owner setup <Arrow />
        </Link>
      </Entry>
    );
  if (!me.actor)
    return (
      <Entry title="Your club account">
        <p>
          Sign in to see your bookings, forms and membership
          {club?.name ? ` with ${club.name}` : ""}.
        </p>
        <Link href="/sign-in?next=/membership" className="button button-accent">
          Sign in <Arrow />
        </Link>
        <p className="member-entry-note">
          New here? Sign in with your email, then apply to join.
        </p>
      </Entry>
    );
  return (
    <MemberDashboard me={me} club={club} onMembershipChanged={refresh} />
  );
}
