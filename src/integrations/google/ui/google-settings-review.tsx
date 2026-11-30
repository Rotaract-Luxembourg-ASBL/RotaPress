"use client";

import { useState } from "react";
import { Dialog } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";

export type GoogleReview = "save" | "enable" | "disable" | "disconnect";
export const googleActionLabels: Record<GoogleReview, string> = {
  save: "Save Google keys",
  enable: "Turn on Google sign-in",
  disable: "Turn off Google sign-in",
  disconnect: "Remove Google keys",
};

export function GoogleSettingsReview({
  action,
  enabled,
  busy,
  error,
  onClose,
  onConfirm,
  onReload,
}: {
  action: GoogleReview;
  /** Whether Google sign-in is on right now. */
  enabled: boolean;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
  onReload: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <Dialog
      title={googleActionLabels[action]}
      onClose={onClose}
      canClose={() => !busy}
    >
      <div className="form-stack">
        <p>
          {action === "save"
            ? enabled
              ? "Saving new keys turns Google sign-in off until you turn it on again. Keys saved earlier are replaced, and the check in step 5 starts again."
              : "The keys are saved and Google sign-in stays off until you turn it on. Keys saved earlier are replaced, and the check in step 5 starts again."
            : action === "enable"
              ? "The Google button appears on your sign-in pages. Afterwards, sign in with Google once to check it works."
              : action === "disable"
                ? "Nobody can sign in with Google until you turn it on again. The saved keys are kept."
                : "The saved keys are removed and Google sign-in is turned off. Nothing is deleted in your Google account."}
        </p>
        <p>
          Everyone who signed in with Google is signed out and signs in
          again, including you.
        </p>
        {error && (
          <Notice>
            {error}{" "}
            <button
              type="button"
              className="inline-button"
              disabled={busy}
              onClick={onReload}
            >
              Reload this page
            </button>
          </Notice>
        )}
        <label className="forms-check">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>
            I understand the change and its effect on Google sessions.
          </span>
        </label>
        <div className="form-actions">
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-accent"
            disabled={busy || !confirmed}
            onClick={onConfirm}
          >
            {busy ? "Saving…" : googleActionLabels[action]}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
