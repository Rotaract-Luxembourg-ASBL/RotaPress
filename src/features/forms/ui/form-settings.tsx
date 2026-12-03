"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { formSettingsSchema } from "../form_schemas";
import type { FormSettingsDto, RetentionPreview } from "../form_types";
import { errorMessage, request } from "@/ui/api";
import { confirmDialog } from "@/ui/confirm";
import { StatusBadge } from "@/ui/collection";
import { Notice } from "@/ui/primitives";

/** Saves the form's settings; the Emails and Settings tabs share one copy. */
export async function saveFormSettings(
  formId: string,
  next: FormSettingsDto,
): Promise<FormSettingsDto> {
  const result = formSettingsSchema.safeParse(next);
  if (!result.success)
    throw new Error(
      result.error.issues.map((issue) => issue.message).join(" "),
    );
  return request<FormSettingsDto>(`/api/admin/forms/${formId}/settings`, {
    method: "POST",
    body: JSON.stringify(result.data),
  });
}

const responses = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "response" : "responses"}`;

/**
 * Deletes responses older than the saved period, after one confirmation. The
 * server deletes at most one batch at a time, so when more remain the button
 * offers the next batch.
 */
function DeleteOldResponses({
  formId,
  title,
  retentionDays,
  unsaved,
}: {
  formId: string;
  title: string;
  retentionDays: number;
  unsaved: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [remaining, setRemaining] = useState(0);

  async function run() {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    setRemaining(0);
    try {
      const preview = await request<RetentionPreview>(
        `/api/admin/forms/${formId}/retention`,
      );
      if (!preview.count) {
        setMessage(
          `No responses are older than ${preview.retentionDays} days.`,
        );
        return;
      }
      const confirmed = await confirmDialog({
        title: `Delete ${preview.count.toLocaleString()} old ${preview.count === 1 ? "response" : "responses"}?`,
        item: title,
        detail: `Received before ${new Date(preview.cutoff).toLocaleDateString()}`,
        line: "This cannot be undone.",
        confirmLabel: "Delete permanently",
        tone: "danger",
      });
      if (!confirmed) return;
      const { deleted } = await request<{ deleted: number }>(
        `/api/admin/forms/${formId}/retention`,
        {
          method: "POST",
          body: JSON.stringify({
            cutoff: preview.cutoff,
            previewToken: preview.previewToken,
            confirm: true,
          }),
        },
      );
      const next = await request<RetentionPreview>(
        `/api/admin/forms/${formId}/retention`,
      );
      setRemaining(next.count);
      setMessage(
        next.count
          ? `Deleted ${responses(deleted)}. More are still older than ${next.retentionDays} days.`
          : `Deleted ${responses(deleted)}.`,
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-option-row">
      <div>
        <strong>Older than {retentionDays} days</strong>
        {error && <Notice>{error}</Notice>}
        {message && <Notice kind="success">{message}</Notice>}
      </div>
      <button
        type="button"
        className="button button-outline"
        disabled={busy || unsaved}
        title={unsaved ? "Save your changes first" : undefined}
        onClick={run}
      >
        {busy
          ? "Checking…"
          : remaining
            ? `Delete the next ${responses(remaining)}`
            : "Delete old responses"}
      </button>
    </div>
  );
}

/** The Settings tab: spam protection and how long responses are kept. */
export function FormSettingsPanel({
  formId,
  title,
  settings,
  archived,
  registration = false,
  canDelete,
  onSaved,
  onDirtyChange,
}: {
  formId: string;
  title: string;
  settings: FormSettingsDto;
  archived: boolean;
  registration?: boolean;
  canDelete: boolean;
  onSaved: (next: FormSettingsDto) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const help = useId();
  const savedDays = settings.retentionDays?.toString() ?? "";
  const [days, setDays] = useState(savedDays);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const dirty = days.trim() !== savedDays;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setSaved(false);
    setBusy(true);
    try {
      const next = await saveFormSettings(formId, {
        ...settings,
        retentionDays: days.trim() ? Number(days) : null,
      });
      onSaved(next);
      setDays(next.retentionDays?.toString() ?? "");
      setSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel form-options" aria-label="Form settings">
      <div className="form-option-row">
        <strong>Spam protection</strong>
        <StatusBadge tone="success">On</StatusBadge>
      </div>
      <form onSubmit={save}>
        <fieldset
          className="form-stack forms-fieldset"
          disabled={busy || archived}
        >
          <label>
            Keep responses for (days)
            <input
              className="form-option-number"
              aria-describedby={help}
              disabled={registration}
              type="number"
              inputMode="numeric"
              min={1}
              max={36500}
              step={1}
              value={days}
              onChange={(event) => {
                setDays(event.target.value);
                setSaved(false);
              }}
              placeholder="No limit"
            />
          </label>
          <p id={help} className="field-help">
            {registration
              ? "Registrations are kept with the event's bookings."
              : "Nothing is deleted until you choose Delete old responses."}
          </p>
          {error && <Notice>{error}</Notice>}
          {!registration && (
            <div className="form-option-save">
              <button className="button button-accent" disabled={!dirty}>
                {busy ? "Saving…" : "Save"}
              </button>
              <span role="status" className="muted">
                {dirty ? "Unsaved changes" : saved ? "Saved" : ""}
              </span>
            </div>
          )}
        </fieldset>
      </form>
      {!registration && canDelete && settings.retentionDays !== null && (
        <DeleteOldResponses
          formId={formId}
          title={title}
          retentionDays={settings.retentionDays}
          unsaved={dirty}
        />
      )}
    </section>
  );
}
