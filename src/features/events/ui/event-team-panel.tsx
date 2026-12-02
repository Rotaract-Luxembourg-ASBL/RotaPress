"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/ui/dialog";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import type { EventDraft, EventTeam } from "../event_schemas";

export function EventTeamPanel({
  event,
  disabled,
  onSaved,
}: {
  event: EventDraft;
  disabled: boolean;
  onSaved: (event: EventDraft) => void;
}) {
  const { data, error: loadError } = useResource<EventTeam>(
    `/api/admin/events/${event.id}/team`,
  );
  const [role, setRole] = useState<"editor" | "registration-manager">("editor");
  const [userId, setUserId] = useState("");
  const [review, setReview] = useState<{
    operation: "grant" | "revoke";
    role: "editor" | "registration-manager";
    userId: string;
    name: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const canManage =
    !event.archived && event.capabilities.includes("events.team.manage");
  const candidates =
    data?.candidates.filter(
      (candidate) =>
        !data.members.some((person) => person.userId === candidate.userId),
    ) ?? [];
  async function confirm() {
    if (!review || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const saved = await request<EventDraft>(
        `/api/admin/events/${event.id}/editors`,
        {
          method: "POST",
          body: JSON.stringify({
            userId: review.userId,
            role: review.role,
            operation: review.operation,
            expectedVersion: event.version,
            confirmed: true,
          }),
        },
      );
      setReview(undefined);
      onSaved(saved);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel form-stack settings-form" aria-label="Event team">
      <h2>Event team</h2>
      <p className="small muted">
        Editors can edit this event's draft details and pages. The responsible
        manager also manages publication, features, its team and archival.
        Club-wide permissions remain separate.
      </p>
      {loadError ? (
        <Notice>{loadError}</Notice>
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <ul className="content-rows">
            {data.members.map((person) => (
              <li className="content-row" key={person.userId}>
                <div>
                  <strong>{person.name}</strong>
                  <p className="small muted">
                    {person.role === "manager"
                      ? "Responsible manager"
                      : person.role === "registration-manager"
                        ? "Registration manager"
                        : "Event editor"}
                    {person.status !== "approved"
                      ? ` · ${person.status} — access inactive`
                      : ""}
                  </p>
                </div>
                {canManage && person.role !== "manager" && (
                  <button
                    className="button button-outline button-small"
                    disabled={disabled || busy}
                    onClick={() =>
                      setReview({
                        ...person,
                        role:
                          person.role === "registration-manager"
                            ? "registration-manager"
                            : "editor",
                        operation: "revoke",
                      })
                    }
                  >
                    {person.role === "editor"
                      ? "Remove editor"
                      : "Remove registration manager"}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {canManage && (
            <form
              className="form-stack"
              onSubmit={(submission) => {
                submission.preventDefault();
                const candidate = candidates.find(
                  (person) => person.userId === userId,
                );
                if (candidate)
                  setReview({ ...candidate, role, operation: "grant" });
              }}
            >
              <label>
                Event role
                <select
                  value={role}
                  disabled={disabled || busy}
                  onChange={(e) => setRole(e.target.value as typeof role)}
                >
                  <option value="editor">Event editor</option>
                  <option value="registration-manager">
                    Registration manager
                  </option>
                </select>
              </label>
              <label>
                Add event editor
                <select
                  required
                  value={userId}
                  disabled={disabled || busy}
                  onChange={(change) => setUserId(change.target.value)}
                >
                  <option value="">Choose an approved member</option>
                  {candidates.map((candidate) => (
                    <option key={candidate.userId} value={candidate.userId}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
              </label>
              <div>
                <button
                  className="button button-outline"
                  disabled={disabled || busy || !userId}
                >
                  Review editor access
                </button>
              </div>
              {disabled && (
                <p className="field-help">
                  Save your event changes before changing team access.
                </p>
              )}
            </form>
          )}
        </>
      )}
      {review && (
        <ConfirmDialog
          title={
            review.operation === "grant"
              ? "Give access to this event?"
              : "Remove access to this event?"
          }
          item={review.name}
          detail={`${review.role === "registration-manager" ? "Registration manager" : "Event editor"} · ${event.title}`}
          line={
            review.operation === "grant"
              ? review.role === "registration-manager"
                ? "They can read responses, export them and cancel registrations for this event only."
                : "They can edit this event’s draft only. Publishing and other events stay closed to them."
              : "It stops straight away. Any access they have through the club stays."
          }
          confirmLabel={review.operation === "grant" ? "Give access" : "Remove access"}
          busy={busy}
          problem={error || undefined}
          onCancel={() => setReview(undefined)}
          onConfirm={() => void confirm()}
        />
      )}
    </section>
  );
}
