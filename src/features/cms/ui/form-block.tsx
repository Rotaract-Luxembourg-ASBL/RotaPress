"use client";

import type { ReactNode } from "react";
import { CanvasLink } from "./canvas-link";
import { useTemplateContactForm } from "./template-contact-preview";
import type { CustomField } from "@puckeditor/core";
import { useResource } from "@/ui/api";
import { useCurrentUser } from "@/ui/admin-shell";
import type { FormDto, PublicFormDto } from "@/features/forms/form_types";
import { DraftPreview } from "@/features/forms/ui/form-edit-panels";
import { useEditorEvent, useRefreshOnFocus } from "./event-editor-scope";
import { FormPicker } from "./form-picker";
import { ConnectionError } from "./connected-source";

export const formField: CustomField<string> = {
  type: "custom",
  label: "Form",
  render: ({ value, onChange, readOnly }) => (
    <FormPicker value={value} onChange={onChange} disabled={readOnly} />
  ),
};

/** Pages using an unpublished form cannot be published, so the preview says so. */
export function FormDraftNote({
  form,
  children,
}: {
  form: FormDto;
  children?: ReactNode;
}) {
  return (
    <p className="field-help">
      Form draft preview{children}
      {!form.publishedVersionId && (
        <>
          {" · Not published"}
          {(!form.event || form.event.canEdit) && (
            <>
              {" · "}
              <CanvasLink href={`/admin/forms/${form.id}`}>
                Open form ↗
              </CanvasLink>
            </>
          )}
        </>
      )}
    </p>
  );
}

function PublishedFormPreview({ formId }: { formId: string }) {
  const { data, error, refresh } = useResource<PublicFormDto>(
    `/api/forms/${formId}`,
  );
  useRefreshOnFocus(refresh);
  if (error)
    return (
      <div className="cms-block cms-image-placeholder">
        Publish this form in Forms to preview it here.
      </div>
    );
  if (!data)
    return <div className="cms-block cms-image-placeholder">Loading form…</div>;
  return (
    <section className="cms-block">
      <DraftPreview
        key={data.versionId}
        definition={data.definition}
        embedded
      />
    </section>
  );
}

function ClubFormPreview({ formId }: { formId: string }) {
  const { data, error, refresh } = useResource<FormDto>(
    `/api/admin/forms/${formId}`,
  );
  useRefreshOnFocus(refresh);
  if (error)
    return (
      <div className="cms-block cms-image-placeholder">
        <ConnectionError error={error} onRetry={refresh} />
      </div>
    );
  if (!data)
    return <div className="cms-block cms-image-placeholder">Loading form…</div>;
  if (data.archived || data.event || data.kind === "registration")
    return (
      <div className="cms-block cms-image-placeholder">
        Choose an active club form in the block settings.
      </div>
    );
  return (
    <section className="cms-block" aria-label="Club form preview">
      <FormDraftNote form={data} />
      <DraftPreview key={data.draftRevision} definition={data.draft} embedded />
    </section>
  );
}

function EventFormPreview({
  formId,
  eventId,
}: {
  formId: string;
  eventId: string;
}) {
  const { data, error, refresh } = useResource<{ forms: FormDto[] }>(
    `/api/admin/events/${eventId}/forms`,
  );
  useRefreshOnFocus(refresh);
  const form = data?.forms.find(
    (item) => item.id === formId && item.kind === "event",
  );
  if (!form)
    return (
      <div className="cms-block cms-image-placeholder">
        {error ??
          (data
            ? "Choose an event form in the block settings."
            : "Loading event forms…")}
      </div>
    );
  return (
    <section className="cms-block" aria-label="Event form preview">
      <DraftPreview key={form.draftRevision} definition={form.draft} embedded />
      <FormDraftNote form={form} />
    </section>
  );
}

export function FormEditorPreview({
  formId,
  eventId,
}: {
  formId: string;
  eventId?: string;
}) {
  const { features, capabilities } = useCurrentUser();
  const context = useEditorEvent();
  const exampleForm = useTemplateContactForm(formId);
  const id = eventId ?? context?.id;
  if (exampleForm)
    return (
      <section className="cms-block">
        <DraftPreview definition={exampleForm} embedded />
      </section>
    );
  if (!features.forms)
    return (
      <div className="cms-block cms-image-placeholder">
        Forms is turned off in Settings → Features.
      </div>
    );
  if (id) return <EventFormPreview formId={formId} eventId={id} />;
  return formId ? (
    capabilities.includes("forms.edit") ? (
      <ClubFormPreview key={formId} formId={formId} />
    ) : (
      <PublishedFormPreview key={formId} formId={formId} />
    )
  ) : (
    <div className="cms-block cms-image-placeholder">
      Choose a reusable form in the Block settings.
    </div>
  );
}
