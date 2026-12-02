"use client";

import { ConfirmDialog } from "@/ui/dialog";

export type GoogleReview = "save" | "enable" | "disable" | "disconnect";
export const googleActionLabels: Record<GoogleReview, string> = {
  save: "Save Google keys",
  enable: "Turn on Google sign-in",
  disable: "Turn off Google sign-in",
  disconnect: "Remove Google keys",
};

const buttons: Record<GoogleReview, string> = {
  save: "Save keys",
  enable: "Turn on",
  disable: "Turn off",
  disconnect: "Remove keys",
};

/** One short confirmation before Google sign-in changes for everyone. */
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
  const line =
    action === "save"
      ? enabled
        ? "Google sign-in turns off until you turn it on again, and anyone signed in with Google signs in again."
        : "Google sign-in stays off until you turn it on. Keys saved earlier are replaced."
      : action === "enable"
        ? "The Google button appears on your sign-in pages. Anyone signed in with Google signs in again."
        : action === "disable"
          ? "The keys are kept. Anyone signed in with Google is signed out, including you."
          : "Google sign-in turns off and anyone signed in with Google is signed out. Nothing changes in your Google account.";
  return (
    <ConfirmDialog
      title={`${googleActionLabels[action]}?`}
      line={line}
      confirmLabel={buttons[action]}
      busyLabel="Saving…"
      tone={action === "disconnect" ? "danger" : "default"}
      busy={busy}
      problem={
        error && (
          <>
            {error}{" "}
            <button
              type="button"
              className="inline-button"
              disabled={busy}
              onClick={onReload}
            >
              Reload this page
            </button>
          </>
        )
      }
      onCancel={onClose}
      onConfirm={onConfirm}
    />
  );
}
