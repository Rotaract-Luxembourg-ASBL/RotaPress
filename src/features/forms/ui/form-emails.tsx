"use client";

import { useEffect, useId, useState } from "react";
import type { FormSettingsDto } from "../form_types";
import { errorMessage, request, useResource } from "@/ui/api";
import { StatusBadge } from "@/ui/collection";
import { Loading, Notice } from "@/ui/primitives";
import { SwitchRow } from "@/ui/settings-widgets";
import { renderEmail } from "@/integrations/email/email_templates";
import {
  emailTemplateSchema,
  type EmailTemplate,
  type ScopedEmailWorkspace,
} from "@/integrations/email/email_schemas";
import { saveFormSettings } from "./form-settings";

const templates = "/api/admin/email-templates";
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const addressList = (text: string) =>
  text
    .split(/\n|,/)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

/**
 * Every email a form sends, with one Save: who on the team is told about a
 * response, its wording, and the thank-you to the visitor.
 */
export function FormEmailsPanel(props: {
  formId: string;
  settings: FormSettingsDto;
  archived: boolean;
  hasEmailQuestion: boolean;
  onSaved: (next: FormSettingsDto) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { data, error, refresh } = useResource<ScopedEmailWorkspace>(
    `${templates}?kind=form&id=${props.formId}`,
  );
  if (error)
    return (
      <>
        <Notice>{error}</Notice>
        <button className="button button-outline" onClick={refresh}>
          Try again
        </button>
      </>
    );
  return data ? <EmailsForm {...props} workspace={data} /> : <Loading />;
}

function EmailsForm({
  formId,
  settings,
  archived,
  hasEmailQuestion,
  onSaved,
  onDirtyChange,
  workspace: initial,
}: {
  formId: string;
  settings: FormSettingsDto;
  archived: boolean;
  hasEmailQuestion: boolean;
  onSaved: (next: FormSettingsDto) => void;
  onDirtyChange: (dirty: boolean) => void;
  workspace: ScopedEmailWorkspace;
}) {
  const help = useId();
  const [workspace, setWorkspace] = useState(initial);
  const row = workspace.templates[0];
  const [recipients, setRecipients] = useState(settings.recipients.join("\n"));
  const [thankYou, setThankYou] = useState(settings.thankYou);
  const [custom, setCustom] = useState(row.published !== null);
  const [wording, setWording] = useState<EmailTemplate>(
    row.published ?? row.fallback,
  );
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  const settingsDirty =
    !same(addressList(recipients), settings.recipients) ||
    thankYou !== settings.thankYou;
  const wordingDirty = custom
    ? !same(wording, row.published)
    : row.published !== null;
  const dirty = settingsDirty || wordingDirty;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  const locked = archived || workspace.readOnly;
  const checked = emailTemplateSchema.safeParse(wording);
  const rendered =
    preview && checked.success
      ? renderEmail(row.key, checked.data, {
          clubName: workspace.clubName,
          code: "12345678",
          actionUrl: "https://preview.invalid/response",
          unsubscribeUrl: "https://preview.invalid/email/unsubscribe",
        })
      : null;

  async function change(body: Record<string, unknown>) {
    const next = await request<ScopedEmailWorkspace>(templates, {
      method: "POST",
      body: JSON.stringify({
        target: { kind: "form", id: formId },
        key: row.key,
        ...body,
      }),
    });
    setWorkspace(next);
    return next.templates[0];
  }

  async function save() {
    setError(undefined);
    setSaved(false);
    if (custom && !checked.success) {
      setError(checked.error.issues.map((issue) => issue.message).join(" "));
      return;
    }
    setBusy(true);
    try {
      if (settingsDirty) {
        const next = await saveFormSettings(formId, {
          ...settings,
          recipients: addressList(recipients),
          thankYou,
        });
        onSaved(next);
        setRecipients(next.recipients.join("\n"));
        setThankYou(next.thankYou);
      }
      if (wordingDirty && custom && checked.success) {
        const draft = await change({
          operation: "save",
          expectedVersion: row.version,
          draft: checked.data,
        });
        const published = await change({
          operation: "publish",
          expectedVersion: draft.version,
        });
        setWording(published.published ?? checked.data);
      } else if (wordingDirty) {
        await change({ operation: "useDefault", expectedVersion: row.version });
      }
      setSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const edit = <K extends keyof EmailTemplate>(
    key: K,
    value: EmailTemplate[K],
  ) => {
    setWording((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };
  return (
    <section
      className="panel form-options"
      aria-label={`Emails for ${workspace.name}`}
    >
      <fieldset className="form-stack forms-fieldset" disabled={busy || locked}>
        <h2>Email to the team</h2>
        <label>
          Send to
          <textarea
            rows={3}
            aria-describedby={`${help}-to`}
            value={recipients}
            onChange={(event) => {
              setRecipients(event.target.value);
              setSaved(false);
            }}
            placeholder="team@example.org"
          />
        </label>
        <p id={`${help}-to`} className="field-help">
          One address per line, up to 10.
        </p>
        <div className="form-option-row">
          <span>
            <strong>Wording</strong>{" "}
            <StatusBadge tone={custom ? "success" : "neutral"}>
              {custom ? "Custom" : "Club default"}
            </StatusBadge>
          </span>
          <button
            type="button"
            className="button button-outline"
            onClick={() => {
              // The last custom wording is kept, so it comes back here.
              if (!custom) setWording(row.published ?? row.draft);
              setCustom(!custom);
              setPreview(false);
              setSaved(false);
            }}
          >
            {custom ? "Use club default" : "Customize"}
          </button>
        </div>
        {custom && (
          <>
            <div className="form-pair">
              <label>
                Subject
                <input
                  value={wording.subject}
                  maxLength={160}
                  onChange={(event) => edit("subject", event.target.value)}
                />
              </label>
              <label>
                Heading
                <input
                  value={wording.heading}
                  maxLength={160}
                  onChange={(event) => edit("heading", event.target.value)}
                />
              </label>
            </div>
            <label>
              Message
              <textarea
                rows={5}
                aria-describedby={`${help}-body`}
                value={wording.body}
                maxLength={3000}
                onChange={(event) => edit("body", event.target.value)}
              />
            </label>
            <p id={`${help}-body`} className="field-help">
              {"{{club_name}}"} is replaced by the club&apos;s name.
            </p>
            <label>
              Button text
              <input
                value={wording.buttonLabel}
                maxLength={60}
                onChange={(event) => edit("buttonLabel", event.target.value)}
              />
            </label>
            <div>
              <button
                type="button"
                className="button button-outline"
                aria-pressed={preview}
                onClick={() => setPreview(!preview)}
              >
                {preview ? "Hide preview" : "Preview email"}
              </button>
            </div>
            {rendered && (
              <div className="form-email-preview">
                <p>
                  <strong>Subject:</strong> {rendered.subject}
                </p>
                <iframe
                  title="Email preview"
                  sandbox=""
                  srcDoc={rendered.html}
                />
              </div>
            )}
          </>
        )}
        <hr />
        <h2>Email to the visitor</h2>
        <SwitchRow
          label="Send a thank-you email"
          description={
            hasEmailQuestion
              ? "Sends the message visitors read after sending."
              : "Add an Email question so it can be sent."
          }
          checked={thankYou}
          onChange={(value) => {
            setThankYou(value);
            setSaved(false);
          }}
        />
        {error && <Notice>{error}</Notice>}
        <div className="form-option-save">
          <button
            type="button"
            className="button button-accent"
            disabled={!dirty}
            onClick={save}
          >
            {busy ? "Saving…" : "Save"}
          </button>
          <span role="status" className="muted">
            {dirty ? "Unsaved changes" : saved ? "Saved" : ""}
          </span>
        </div>
      </fieldset>
    </section>
  );
}
