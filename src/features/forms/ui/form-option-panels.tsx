"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { FormDto, FormSettingsDto } from "../form_types";
import { useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import { FormEmailsPanel } from "./form-emails";
import { FormSettingsPanel } from "./form-settings";
import { WebhookSettingsPanel } from "./webhook-settings";

function Panel({
  tab,
  current,
  children,
}: {
  tab: string;
  current: string;
  children: ReactNode;
}) {
  return (
    <div
      id={`form-panel-${tab}`}
      role="tabpanel"
      aria-labelledby={`form-tab-${tab}`}
      hidden={current !== tab}
    >
      {children}
    </div>
  );
}

/**
 * The Settings, Emails and Developer tabs. Settings and Emails edit one saved
 * copy of the form's settings, so saving one never undoes the other.
 */
export function FormOptionPanels({
  form,
  tab,
  title,
  hasEmailQuestion,
  canDelete,
  canDevelop,
  onDirtyChange,
}: {
  form: FormDto;
  tab: string;
  title: string;
  hasEmailQuestion: boolean;
  canDelete: boolean;
  canDevelop: boolean;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const resource = useResource<FormSettingsDto>(
    `/api/admin/forms/${form.id}/settings`,
  );
  const [saved, setSaved] = useState<FormSettingsDto>();
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [emailsDirty, setEmailsDirty] = useState(false);
  const dirty = settingsDirty || emailsDirty;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  const settings = saved ?? resource.data;
  const registration = form.kind === "registration";
  const loaded = (body: (value: FormSettingsDto) => ReactNode) =>
    resource.error ? (
      <Notice>{resource.error}</Notice>
    ) : settings ? (
      body(settings)
    ) : (
      <Loading />
    );
  return (
    <>
      <Panel tab="settings" current={tab}>
        {loaded((value) => (
          <FormSettingsPanel
            formId={form.id}
            title={title}
            settings={value}
            archived={form.archived}
            registration={registration}
            canDelete={canDelete}
            onSaved={setSaved}
            onDirtyChange={setSettingsDirty}
          />
        ))}
      </Panel>
      <Panel tab="emails" current={tab}>
        {loaded((value) => (
          <FormEmailsPanel
            formId={form.id}
            settings={value}
            archived={form.archived}
            hasEmailQuestion={hasEmailQuestion}
            onSaved={setSaved}
            onDirtyChange={setEmailsDirty}
          />
        ))}
      </Panel>
      {canDevelop && (
        <Panel tab="developer" current={tab}>
          <WebhookSettingsPanel formId={form.id} archived={form.archived} />
        </Panel>
      )}
    </>
  );
}
