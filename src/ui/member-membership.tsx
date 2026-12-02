"use client";

import Link from "next/link";
import { useState } from "react";
import type { PublicFormDto } from "@/features/forms/form_types";
import { PublicFormContent } from "@/features/forms/ui/public-form";
import {
  type CurrentUser,
  type MembershipStatus,
  errorMessage,
  request,
  useResource,
} from "./api";
import { Icon, type IconName } from "./icon";
import { Loading, Notice } from "./primitives";

type State = MembershipStatus | "none";

/** One plain sentence per membership state; the server still decides every change. */
const states: Record<
  State,
  { label: string; title: string; line: string; icon: IconName; tone: string }
> = {
  none: {
    label: "Not a member yet",
    title: "Join the club",
    line: "Apply with this account. The club reviews every application.",
    icon: "members",
    tone: "neutral",
  },
  pending: {
    label: "Application pending",
    title: "Application sent",
    line: "The club is reviewing your application. This page shows their decision.",
    icon: "clock",
    tone: "info",
  },
  approved: {
    label: "Active member",
    title: "Active member",
    line: "You're part of the club.",
    icon: "check",
    tone: "success",
  },
  suspended: {
    label: "Membership paused",
    title: "Membership paused",
    line: "Contact the club if you need help with your membership.",
    icon: "alert",
    tone: "warning",
  },
  rejected: {
    label: "Application not approved",
    title: "Application not approved",
    line: "Contact the club with any questions, or apply again.",
    icon: "info",
    tone: "neutral",
  },
  former: {
    label: "Former member",
    title: "Membership ended",
    line: "You're welcome to apply again whenever you like.",
    icon: "members",
    tone: "neutral",
  },
};

export function membershipState(me: CurrentUser): State {
  return me.membership?.status ?? "none";
}

/** The short chip beside the greeting; nothing for an account without membership. */
export function MembershipChip({ me }: { me: CurrentUser }) {
  const state = membershipState(me);
  if (state === "none") return null;
  return (
    <span className={`member-chip member-chip-${states[state].tone}`}>
      {states[state].label}
    </span>
  );
}

function canApply(state: State) {
  return state === "none" || state === "rejected" || state === "former";
}

/**
 * Membership status with the next step. On the overview it appears only when
 * there is something to know or do; under My details it always shows. The club's
 * published application form opens in place for first-time applicants and under
 * My details; returning applicants get a link to it from the overview.
 */
export function MembershipStatusCard({
  me,
  onChanged,
  full = false,
}: {
  me: CurrentUser;
  onChanged: () => void;
  full?: boolean;
}) {
  const state = membershipState(me);
  const copy = states[state];
  const apply = canApply(state);
  const application = useResource<{ form: PublicFormDto | null }>(
    apply ? "/api/membership/form" : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  if (!full && state === "approved") return null;
  const inline = full || state === "none";

  async function applyNow() {
    setBusy(true);
    setError(undefined);
    try {
      await request("/api/membership", { method: "POST", body: "{}" });
      setSent(true);
      onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const form = application.data?.form;
  return (
    <section
      className={`member-card member-status member-status-${copy.tone}`}
      aria-label="Your membership"
      id="membership"
    >
      <span className="member-status-icon" aria-hidden="true">
        <Icon name={copy.icon} />
      </span>
      <div className="member-status-copy">
        <h2>{copy.title}</h2>
        <p>{copy.line}</p>
      </div>
      {apply && (
        <div className="member-status-action">
          {application.error ? (
            <button
              type="button"
              className="button button-outline"
              onClick={application.refresh}
            >
              Try again
            </button>
          ) : !application.data ? null : form ? (
            !inline && (
              <Link
                className="button button-accent"
                href="/membership?tab=details#apply"
              >
                Fill in the application
              </Link>
            )
          ) : (
            <button
              type="button"
              className="button button-accent"
              onClick={() => void applyNow()}
              disabled={busy}
            >
              {busy ? "Sending…" : "Apply for membership"}
            </button>
          )}
        </div>
      )}
      {state === "pending" && (
        <div className="member-status-action">
          <button
            type="button"
            className="inline-button"
            onClick={onChanged}
          >
            Check again
          </button>
        </div>
      )}
      {(error || application.error || sent) && (
        <div className="member-status-feedback">
          {sent && !error && (
            <Notice kind="success">Application sent.</Notice>
          )}
          {error && <Notice>{error}</Notice>}
          {application.error && (
            <Notice>
              The application could not be loaded. {application.error}
            </Notice>
          )}
        </div>
      )}
      {inline && apply && form && (
        <div className="member-application" id="apply">
          <PublicFormContent
            key={form.versionId}
            form={form}
            onSubmitted={onChanged}
          />
        </div>
      )}
      {inline && apply && !application.data && !application.error && (
        <Loading />
      )}
    </section>
  );
}
