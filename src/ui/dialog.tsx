"use client";

import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { Icon } from "./icon";
import { Notice } from "./primitives";

export type DialogSize = "small" | "medium" | "large";

/**
 * The one administration dialog: a title bar with close, the content, and the
 * buttons on the right. The native modal contains focus, Escape closes it and
 * focus returns to whatever opened it. On a phone it becomes a sheet.
 */
export function Dialog({
  title,
  children,
  onClose,
  canClose = () => true,
  initialFocusRef,
  size = "medium",
  actions,
}: {
  title: string;
  children: ReactNode;
  /** A `DialogActions` kept in view under the content. */
  actions?: ReactNode;
  onClose: () => void;
  canClose?: () => boolean | Promise<boolean>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  size?: DialogSize;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const trigger = document.activeElement;
    const dialog = ref.current;
    dialog?.showModal();
    initialFocusRef?.current?.focus();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, [initialFocusRef]);
  const asking = useRef(false);
  // canClose may ask first ("Leave without saving?") and answer later.
  async function dismiss() {
    if (asking.current) return;
    asking.current = true;
    try {
      if (await canClose()) onClose();
    } finally {
      asking.current = false;
    }
  }
  return (
    <dialog
      ref={ref}
      className="admin-dialog"
      data-size={size}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Escape in a dialog opened from this one belongs to that dialog.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        void dismiss();
      }}
    >
      <header className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="dialog-close"
          onClick={() => void dismiss()}
          aria-label="Close dialog"
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="dialog-body">{children}</div>
      {actions}
    </dialog>
  );
}

/** The buttons of a dialog: quiet extras on the left, the main action last. */
export function DialogActions({
  children,
  aside,
}: {
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="dialog-actions">
      {aside && <div className="dialog-actions-aside">{aside}</div>}
      {children}
    </div>
  );
}

/**
 * A confirmation: a short question, the item, at most one line about what
 * happens, and the buttons. Deletions use the destructive style.
 */
export function ConfirmDialog({
  title,
  item,
  detail,
  items,
  line,
  confirmLabel,
  cancelLabel = "Cancel",
  busyLabel = "Working…",
  tone = "default",
  busy = false,
  disabled = false,
  problem,
  extra,
  children,
  onConfirm,
  onCancel,
}: {
  title: string;
  item?: ReactNode;
  detail?: ReactNode;
  /** Several things at once, in place of one item. */
  items?: string[];
  line?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  busyLabel?: string;
  tone?: "default" | "danger";
  busy?: boolean;
  disabled?: boolean;
  problem?: ReactNode;
  extra?: ReactNode;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title={title}
      size="small"
      onClose={onCancel}
      canClose={() => !busy}
      initialFocusRef={tone === "danger" ? cancelRef : confirmRef}
      actions={
        <DialogActions>
          {extra}
          <button
            ref={cancelRef}
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={`button ${tone === "danger" ? "button-danger" : "button-accent"}`}
            disabled={busy || disabled}
            onClick={onConfirm}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </DialogActions>
      }
    >
      <div className="dialog-confirm">
        {problem && <Notice>{problem}</Notice>}
        {item && (
          <p className="dialog-subject">
            <strong>{item}</strong>
            {detail && <span>{detail}</span>}
          </p>
        )}
        {items && (
          <ul className="dialog-items">
            {items.map((name, index) => (
              <li key={index}>{name}</li>
            ))}
          </ul>
        )}
        {line && <p className="dialog-line">{line}</p>}
        {children}
      </div>
    </Dialog>
  );
}
