"use client";

import { useResource } from "@/ui/api";
import type { FormDto } from "@/features/forms/form_types";
import type { RegistrationSettingsDto } from "@/features/events/registration_schemas";
import { PublicFields } from "@/features/forms/ui/public-fields";
import { useEditorEvent, useRefreshOnFocus } from "./event-editor-scope";
import { FormDraftNote } from "./form-block";
import { CanvasLink } from "./canvas-link";

/** The block is bound to its page's trusted event, never an editable event ID. */
export function EventRegistrationPreview({ eventId }: { eventId?: string }) {
  const context = useEditorEvent();
  const id = eventId ?? context?.id;
  const settings = useResource<
    Pick<RegistrationSettingsDto, "authority" | "formId" | "open">
  >(id ? `/api/admin/events/${id}/registration-preview` : null);
  const forms = useResource<{ forms: FormDto[] }>(
    id ? `/api/admin/events/${id}/forms` : null,
  );
  useRefreshOnFocus(settings.refresh);
  useRefreshOnFocus(forms.refresh);
  const selected = forms.data?.forms.find(
    (form) => form.id === settings.data?.formId,
  );
  return (
    <section
      className="cms-block forms-public"
      aria-label="Event registration preview"
    >
      <h2>{selected?.draft.title ?? "Event registration"}</h2>
      {selected ? (
        <>
          <p>{selected.draft.description}</p>
          <PublicFields
            fields={selected.draft.fields}
            layout={selected.draft.layout}
            answers={{}}
            disabled
            onChange={() => {}}
          />
          <button className="button button-accent" disabled>
            {selected.draft.submitLabel}
          </button>
          <FormDraftNote form={selected}>
            {settings.data?.open
              ? " · Registration open"
              : " · Registration closed"}
          </FormDraftNote>
        </>
      ) : (
        <p>
          {settings.data?.authority === "luma"
            ? "The published Luma registration link appears here when available."
            : "No registration form yet."}
        </p>
      )}
      {settings.error && <p className="field-help">{settings.error}</p>}
      {id && (
        <CanvasLink href={`/admin/events/${id}?tab=participation`}>
          Set up registration ↗
        </CanvasLink>
      )}
    </section>
  );
}
