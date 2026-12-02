"use client";

import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmDialog } from "./dialog";

export type ConfirmOptions = {
  /** A short question: "Delete this photo?". */
  title: string;
  /** The thing it happens to. */
  item?: ReactNode;
  /** Its address or a second identifying detail. */
  detail?: ReactNode;
  /** At most one short line about what happens and what is kept. */
  line?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
};

/**
 * Ask in the application's own dialog instead of the browser's. Resolves true
 * only when the person chooses the action; Cancel, Escape and close resolve false.
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    host.dataset.confirmHost = "";
    // The member portal themes its dialogs; everything else uses the admin look.
    (document.querySelector(".member-portal") ?? document.body).append(host);
    const root = createRoot(host);
    const settle = (confirmed: boolean) => {
      root.unmount();
      host.remove();
      resolve(confirmed);
    };
    root.render(
      <ConfirmDialog
        {...options}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />,
    );
  });
}

/** Before unsaved input is dropped: closing a form, leaving a page, reloading. */
export function confirmDiscard(
  title = "Leave without saving?",
  line = "Your changes will be lost.",
  confirmLabel = "Discard changes",
): Promise<boolean> {
  return confirmDialog({
    title,
    line,
    confirmLabel,
    cancelLabel: "Keep editing",
    tone: "danger",
  });
}

// The control being activated right now, so a link or tab can be followed again
// once the person agrees. It is forgotten as soon as that click has been handled.
let activating: HTMLElement | null = null;
let passing = false;
let asking = false;
if (typeof document !== "undefined")
  document.addEventListener(
    "click",
    (event) => {
      if (passing || !(event.target instanceof HTMLElement)) return;
      activating =
        event.target.closest<HTMLElement>(
          "a, button, summary, [role='tab'], [role='menuitem']",
        ) ?? event.target;
      setTimeout(() => {
        activating = null;
      });
    },
    true,
  );

/**
 * For guards that must answer at once (a link click, a tab, a menu choice):
 * true when nothing unsaved would be lost. Otherwise it answers false, asks
 * "Leave without saving?" in the app dialog and, on agreement, runs `retry`,
 * by default the same click again, during which every guard answers true.
 */
export function mayDiscard(
  dirty: boolean,
  title = "Leave without saving?",
  retry?: () => void,
): boolean {
  if (!dirty || passing) return true;
  if (asking) return false;
  const control = activating;
  const again = retry ?? (() => control?.isConnected && control.click());
  asking = true;
  void confirmDiscard(title).then((agreed) => {
    asking = false;
    if (!agreed) return;
    passing = true;
    try {
      again();
    } finally {
      passing = false;
    }
  });
  return false;
}
