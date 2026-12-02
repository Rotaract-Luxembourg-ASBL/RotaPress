"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { AccountWorkspace } from "@/features/members/profile_schemas";
import { errorMessage, request } from "./api";
import { Notice } from "./primitives";

const languages = [
  ["en", "English"],
  ["fr", "Français"],
  ["lb", "Lëtzebuergesch"],
] as const;

/** The member's own details. Saving checks the version the form was opened with. */
export function MemberProfileEditor({
  initial,
  onSaved,
  onDirty,
}: {
  initial: AccountWorkspace;
  onSaved: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [profile, setProfile] = useState(initial.profile);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const dirty = JSON.stringify(profile) !== JSON.stringify(saved.profile);
  useEffect(() => {
    onDirty(dirty || busy);
    return () => onDirty(false);
  }, [dirty, busy, onDirty]);
  function edit(next: Partial<typeof profile>) {
    setProfile({ ...profile, ...next });
    setMessage("");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await request<AccountWorkspace>("/api/account", {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: saved.version, profile }),
      });
      setSaved(next);
      setProfile(next.profile);
      setMessage("Your details are saved.");
      onSaved();
    } catch (cause) {
      // Entered details stay in the form so nothing is lost.
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="member-card member-profile-form"
      onSubmit={save}
      aria-labelledby="member-details-title"
    >
      <header className="member-card-heading">
        <h2 id="member-details-title">Your details</h2>
      </header>
      <fieldset disabled={busy} className="member-profile-fields">
        <label>
          Name
          <input
            value={profile.displayName}
            maxLength={120}
            autoComplete="name"
            data-private
            onChange={(e) => edit({ displayName: e.target.value })}
          />
        </label>
        <label>
          Email
          <input type="email" value={initial.email} readOnly data-private />
          <span className="field-help">You sign in with this address.</span>
        </label>
        <label>
          Phone
          <input
            type="tel"
            value={profile.phone}
            maxLength={80}
            autoComplete="tel"
            data-private
            onChange={(e) => edit({ phone: e.target.value })}
          />
        </label>
        <fieldset className="member-choice">
          <legend>Language</legend>
          <div>
            {languages.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="member-language"
                  value={value}
                  checked={profile.locale === value}
                  onChange={() => edit({ locale: value })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="member-field-wide">
          About you
          <textarea
            value={profile.bio}
            rows={3}
            maxLength={1000}
            data-private
            onChange={(e) => edit({ bio: e.target.value })}
          />
        </label>
        <label className="member-field-wide">
          Interests and skills
          <textarea
            value={profile.interests}
            rows={2}
            maxLength={500}
            data-private
            onChange={(e) => edit({ interests: e.target.value })}
          />
        </label>
      </fieldset>
      {error && <Notice>{error}</Notice>}
      {message && !dirty && <Notice kind="success">{message}</Notice>}
      <footer className="member-save-bar">
        <span role="status">
          {busy ? "Saving…" : dirty ? "Unsaved changes" : "All changes saved"}
        </span>
        <button className="button button-accent" disabled={busy || !dirty}>
          {busy ? "Saving…" : "Save changes"}
        </button>
      </footer>
    </form>
  );
}
