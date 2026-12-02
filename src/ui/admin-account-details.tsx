"use client";

import { useState, type FormEvent } from "react";
import type {
  AccountWorkspace,
  MemberProfile,
} from "@/features/members/profile_schemas";
import { errorMessage, request, useResource } from "./api";
import { confirmDiscard } from "./confirm";
import { Dialog } from "./dialog";
import { Loading, Notice } from "./primitives";

/**
 * A staff member's own details, edited from the admin account menu while the
 * member portal is off. Saving checks the version the dialog was opened with.
 */
export function AdminAccountDetails({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { data, error, refresh } =
    useResource<AccountWorkspace>("/api/account");
  const [edited, setEdited] = useState<MemberProfile>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const profile = edited ?? data?.profile;
  const dirty =
    Boolean(edited && data) &&
    JSON.stringify(edited) !== JSON.stringify(data?.profile);
  function edit(next: Partial<MemberProfile>) {
    if (profile) setEdited({ ...profile, ...next });
  }
  const canClose = async () =>
    !busy && (!dirty || (await confirmDiscard("Close without saving?")));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!data || !profile || busy) return;
    setBusy(true);
    setProblem("");
    try {
      await request<AccountWorkspace>("/api/account", {
        method: "PATCH",
        body: JSON.stringify({ expectedVersion: data.version, profile }),
      });
      onSaved();
      onClose();
    } catch (cause) {
      // Entered details stay in the dialog so nothing is lost.
      setProblem(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog title="My details" onClose={onClose} canClose={canClose}>
      {error && (
        <Notice>
          {error}{" "}
          <button type="button" className="inline-button" onClick={refresh}>
            Try again
          </button>
        </Notice>
      )}
      {!data && !error && <Loading />}
      {data && profile && (
        <form className="form-stack" onSubmit={save} aria-busy={busy}>
          {problem && <Notice>{problem}</Notice>}
          <label>
            Name
            <input
              value={profile.displayName}
              maxLength={120}
              autoComplete="name"
              disabled={busy}
              data-private
              onChange={(e) => edit({ displayName: e.target.value })}
            />
          </label>
          <label>
            Email
            <input type="email" value={data.email} readOnly data-private />
            <span className="field-help">You sign in with this address.</span>
          </label>
          <label>
            Phone
            <input
              type="tel"
              value={profile.phone}
              maxLength={80}
              autoComplete="tel"
              disabled={busy}
              data-private
              onChange={(e) => edit({ phone: e.target.value })}
            />
          </label>
          <label>
            Language
            <select
              value={profile.locale}
              disabled={busy}
              onChange={(e) =>
                edit({ locale: e.target.value as MemberProfile["locale"] })
              }
            >
              <option value="en">English</option>
              <option value="fr">Français</option>
              <option value="lb">Lëtzebuergesch</option>
            </select>
          </label>
          <label>
            About you
            <textarea
              value={profile.bio}
              rows={3}
              maxLength={1000}
              disabled={busy}
              data-private
              onChange={(e) => edit({ bio: e.target.value })}
            />
          </label>
          <label>
            Interests and skills
            <textarea
              value={profile.interests}
              rows={2}
              maxLength={500}
              disabled={busy}
              data-private
              onChange={(e) => edit({ interests: e.target.value })}
            />
          </label>
          <footer className="dialog-actions">
            <button
              type="button"
              className="button button-outline"
              disabled={busy}
              onClick={() =>
                void canClose().then((close) => close && onClose())
              }
            >
              Cancel
            </button>
            <button className="button button-accent" disabled={busy || !dirty}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </footer>
        </form>
      )}
    </Dialog>
  );
}
