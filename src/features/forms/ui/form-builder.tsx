"use client";
import { confirmDiscard, mayDiscard } from "@/ui/confirm";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCollectionReturn } from "@/ui/collection-return";
import { useEffect, useState } from "react";
import {
  formDefinitionSchema,
  type FormDefinition,
  type FormField,
} from "../form_schemas";
import type { FormDto } from "../form_types";
import { useCurrentUser } from "@/ui/admin-shell";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import { newQuestionLabels } from "./field-names";
import { Icon } from "@/ui/icon";
import { BuilderIcon } from "./field-icons";
import { DraftPreview, FormSharePanel } from "./form-edit-panels";
import { FormBuildPanel } from "./form-canvas";
import { FormDesignPanel } from "./form-design-panel";
import {
  hasOptions,
  isContentElement,
  MAX_FORM_ELEMENTS,
} from "../form_elements";
import { FormSettingsPanel } from "./form-settings";
import { ScopedEmailTemplates } from "@/integrations/email/ui/scoped-email-templates";
import { FormArchiveAction, formArchiveMessage } from "./form-archive-action";
import { ruleSources } from "../form_logic";
import { applyQuestionChange, followUpQuestion } from "../form_dependencies";

/** Says which question a draft cannot be saved with, and what to do about it. */
function saveProblem(
  path: PropertyKey[],
  message: string,
  draft: FormDefinition,
): string {
  if (path[0] !== "fields" || typeof path[1] !== "number")
    return path[0] === "title" ? "Give your form a title." : message;
  const field = draft.fields[path[1]];
  const name = `${field && isContentElement(field.type) ? "Item" : "Question"} ${path[1] + 1}${field?.label.trim() ? ` (“${field.label.trim()}”)` : ""}`;
  if (path[2] === "label") return `${name} needs its wording.`;
  if (
    path[2] === "options" ||
    (field && hasOptions(field.type) && !field.options.length)
  )
    return `${name}: fill in or delete the empty choice, and keep at least one.`;
  return `${name}: ${message}`;
}

function Builder({
  initial,
  reload,
}: {
  initial: FormDto;
  reload: () => void;
}) {
  const user = useCurrentUser();
  const router = useRouter();
  const collectionReturn = useCollectionReturn("/admin/forms");
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial.draft);
  const [past, setPast] = useState<FormDefinition[]>([]);
  const [future, setFuture] = useState<FormDefinition[]>([]);
  const [tab, setTab] = useState("build");
  const [previewing, setPreviewing] = useState(false);
  const [activity, setActivity] = useState<"save" | "publish">();
  const [emailDirty, setEmailDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Only a failed save or publish can be resolved by loading the saved draft.
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<string>();
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved.draft);
  const canEdit = saved.event ? saved.event.canEdit : true;
  const canPublish = saved.event ? saved.event.canPublish : true;
  const disabled = busy || saved.archived || !canEdit;

  useEffect(() => {
    if (!dirty && !emailDirty) return;
    function preventLoss(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    function followLink(event: MouseEvent) {
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (
        link &&
        link.getAttribute("target") !== "_blank" &&
        !mayDiscard(true)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    window.addEventListener("beforeunload", preventLoss);
    document.addEventListener("click", followLink, true);
    return () => {
      window.removeEventListener("beforeunload", preventLoss);
      document.removeEventListener("click", followLink, true);
    };
  }, [dirty, emailDirty]);

  /** A problem the person can fix on this screen, without reloading. */
  function explain(text: string) {
    setFailed(false);
    setError(text);
  }

  function change(next: FormDefinition) {
    setPast((items) => [...items.slice(-39), draft]);
    setFuture([]);
    setDraft(next);
    setMessage(undefined);
  }

  async function operate(operation: "save" | "publish") {
    setError(undefined);
    setFailed(false);
    setMessage(undefined);
    if (operation === "save" || dirty) {
      const result = formDefinitionSchema.safeParse(draft);
      if (!result.success) {
        const first = result.error.issues[0];
        const position =
          first.path[0] === "fields" && typeof first.path[1] === "number"
            ? first.path[1]
            : null;
        // Open the question that needs attention instead of only naming it.
        if (position !== null) {
          setSelected(draft.fields[position]?.id ?? null);
          setTab("build");
          setPreviewing(false);
        }
        setError(saveProblem(first.path, first.message, draft));
        return;
      }
    }
    setBusy(true);
    setActivity(operation);
    try {
      let base = saved;
      if (operation === "publish" && dirty) {
        base = await request<FormDto>(`/api/admin/forms/${saved.id}/save`, {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: saved.draftRevision,
            definition: draft,
          }),
        });
        setSaved(base);
        setDraft(base.draft);
      }
      const next = await request<FormDto>(
        `/api/admin/forms/${saved.id}/${operation}`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: base.draftRevision,
            ...(operation === "save" ? { definition: draft } : {}),
          }),
        },
      );
      setSaved(next);
      setDraft(next.draft);
      setPast([]);
      setFuture([]);
      setMessage(
        operation === "save"
          ? "Draft saved. Publish when it is ready for visitors."
          : "Form published. Visitors now see your latest saved version.",
      );
    } catch (cause) {
      setError(`${errorMessage(cause)} Your entered changes are still here.`);
      setFailed(true);
    } finally {
      setBusy(false);
      setActivity(undefined);
    }
  }

  function updateField(index: number, field: FormField) {
    const result = applyQuestionChange(draft.fields, index, field);
    if ("problem" in result) {
      explain(result.problem);
      return;
    }
    setError(undefined);
    change({ ...draft, fields: result.fields });
  }

  function addFollowUp(index: number): string | null {
    if (draft.fields.length >= MAX_FORM_ELEMENTS) return null;
    const id = `field_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const fields = [...draft.fields];
    fields.splice(index + 1, 0, followUpQuestion(fields[index], id));
    setSelected(id);
    change({ ...draft, fields });
    return id;
  }

  function duplicateField(index: number) {
    if (draft.fields.length >= MAX_FORM_ELEMENTS) return;
    const fields = [...draft.fields];
    fields.splice(index + 1, 0, {
      ...fields[index],
      id: `field_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`,
      label: `${fields[index].label.slice(0, 193)} (copy)`,
    });
    change({ ...draft, fields });
    setSelected(fields[index + 1].id);
  }

  function moveField(index: number, target: number): boolean {
    if (index === target || target < 0 || target >= draft.fields.length)
      return false;
    const fields = [...draft.fields];
    const [moved] = fields.splice(index, 1);
    fields.splice(target, 0, moved);
    const positions = new Map(
      fields.map((field, position) => [field.id, position]),
    );
    if (
      fields.some((field, position) =>
        ruleSources(field).some(
          (id) => (positions.get(id) ?? position) >= position,
        ),
      )
    ) {
      explain(
        "A question with conditions must stay after the question it depends on. Change its conditions before moving it here.",
      );
      return false;
    }
    setError(undefined);
    change({ ...draft, fields });
    return true;
  }

  function removeField(index: number) {
    if (
      draft.fields.some((field) =>
        ruleSources(field).includes(draft.fields[index].id),
      )
    ) {
      explain(
        "Another question is shown or required depending on this answer. Remove that condition before deleting this question.",
      );
      return;
    }
    change({
      ...draft,
      fields: draft.fields.filter((_, position) => position !== index),
    });
    setSelected(
      draft.fields[index - 1]?.id ?? draft.fields[index + 1]?.id ?? null,
    );
  }

  function addField(newType: FormField["type"], at: number): string | null {
    if (draft.fields.length >= MAX_FORM_ELEMENTS) return null;
    const id = `field_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    setSelected(id);
    change({
      ...draft,
      fields: [
        ...draft.fields.slice(0, at),
        {
          id,
          type: newType,
          label: newQuestionLabels[newType],
          description: "",
          required: false,
          options: hasOptions(newType) ? ["First choice", "Second choice"] : [],
          condition: null,
        },
        ...draft.fields.slice(at),
      ],
    });
    return id;
  }

  const canRead = saved.event
    ? saved.event.canReadSubmissions
    : user.capabilities.includes("submissions.read");
  const canSettings = saved.event
    ? saved.event.canPublish
    : user.capabilities.includes("forms.settings");
  const tabs = [
    ["build", "Questions"],
    ["design", "Design"],
    ...(canSettings ? [["settings", "Settings"]] : []),
    ...(canSettings ? [["emails", "Emails"]] : []),
    ["share", "Share"],
  ];
  const upToDate = saved.publishedVersionNumber === saved.draftRevision;
  const state = saved.archived
    ? "locked"
    : activity
      ? "working"
      : dirty
        ? "dirty"
        : "saved";
  const stateText = {
    locked: "Archived · Read-only",
    working: activity === "publish" ? "Publishing…" : "Saving…",
    dirty: "Unsaved changes",
    saved: `Saved · ${
      upToDate
        ? "Published"
        : saved.publishedVersionId
          ? "Changes not published"
          : "Draft"
    }`,
  }[state];
  // Emails are saved on their own tab, apart from the form's draft.
  const drafting = previewing || tab !== "emails";
  return (
    <div className="form-editor">
      <Link
        className="form-back-link"
        href={
          saved.event
            ? `/admin/events/${saved.event.id}?tab=participation`
            : collectionReturn
        }
      >
        <Icon name="back" />
        {saved.event ? "Back to event" : "All forms"}
      </Link>
      <header className="form-editor-bar">
        <div className="form-editor-name">
          <h1>{draft.title || "Untitled form"}</h1>
          <p>
            <span>
              {saved.event
                ? `Event form · ${saved.event.title}`
                : saved.kind === "membership"
                  ? "Membership application"
                  : "Website form"}
            </span>
            {drafting && (
              <span
                className="form-save-state"
                data-state={state}
                role="status"
              >
                <span className="form-save-dot" aria-hidden="true" />
                {stateText}
              </span>
            )}
          </p>
        </div>
        {drafting && (
          <div className="form-editor-actions">
            <div className="form-editor-history">
              <button
                className="forms-icon-button"
                aria-label="Undo"
                title="Undo"
                disabled={disabled || !past.length}
                onClick={() => {
                  setFuture([draft, ...future]);
                  setDraft(past[past.length - 1]);
                  setPast(past.slice(0, -1));
                  setMessage(undefined);
                }}
              >
                <Icon name="undo" />
              </button>
              <button
                className="forms-icon-button"
                aria-label="Redo"
                title="Redo"
                disabled={disabled || !future.length}
                onClick={() => {
                  setPast([...past, draft]);
                  setDraft(future[0]);
                  setFuture(future.slice(1));
                  setMessage(undefined);
                }}
              >
                <Icon name="redo" />
              </button>
            </div>
            <button
              className="button button-outline"
              aria-pressed={previewing}
              title={
                previewing
                  ? "Return to your questions"
                  : "Try the form as a visitor. Nothing is sent."
              }
              onClick={() => setPreviewing(!previewing)}
            >
              <BuilderIcon name={previewing ? "text" : "preview"} />
              {previewing ? "Back to editing" : "Preview"}
            </button>
            {!saved.archived && (
              <>
                <button
                  className="button button-outline"
                  disabled={disabled || !dirty}
                  onClick={() => operate("save")}
                >
                  Save draft
                </button>
                <button
                  className="button button-accent"
                  disabled={disabled || !canPublish || (!dirty && upToDate)}
                  title={
                    !canPublish
                      ? "Your event manager can publish this form"
                      : !dirty && upToDate
                        ? "Visitors already see this version"
                        : "Make this version the one visitors see"
                  }
                  onClick={() => operate("publish")}
                >
                  Publish form
                </button>
              </>
            )}
            <FormArchiveAction
              form={saved}
              onDeleted={() =>
                router.replace(
                  saved.event
                    ? `/admin/events/${saved.event.id}?tab=participation`
                    : collectionReturn,
                )
              }
              disabled={busy || dirty || !canPublish}
              onChanged={(next) => {
                setSaved(next);
                setDraft(next.draft);
                setMessage(formArchiveMessage(next));
              }}
            />
          </div>
        )}
      </header>
      {!canPublish && drafting && (
        <p className="form-editor-note">
          Your event manager can publish this form.
        </p>
      )}
      {error && (
        <Notice>
          {error}{" "}
          {failed && (
            <button
              className="inline-button"
              onClick={async () => {
                if (
                  !dirty ||
                  (await confirmDiscard(
                    "Reload and lose your changes?",
                    "What you entered is replaced by the saved version.",
                    "Reload",
                  ))
                )
                  reload();
              }}
            >
              Reload saved version
            </button>
          )}
        </Notice>
      )}
      {message && <Notice kind="success">{message}</Notice>}
      <section
        className="form-editor-preview"
        aria-label="Preview"
        hidden={!previewing}
      >
        <DraftPreview definition={draft} />
      </section>
      <div hidden={previewing}>
        <div className="form-editor-navigation">
          <div
            className="form-editor-tabs"
            role="tablist"
            aria-label="Form editor"
            onKeyDown={(event) => {
              const index = tabs.findIndex(([value]) => value === tab);
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % tabs.length
                  : event.key === "ArrowLeft"
                    ? (index + tabs.length - 1) % tabs.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : null;
              if (next === null) return;
              event.preventDefault();
              setTab(tabs[next][0]);
              document.getElementById(`form-tab-${tabs[next][0]}`)?.focus();
            }}
          >
            {tabs.map(([value, label]) => (
              <button
                type="button"
                role="tab"
                key={value}
                id={`form-tab-${value}`}
                aria-selected={tab === value}
                aria-controls={`form-panel-${value}`}
                tabIndex={tab === value ? 0 : -1}
                onClick={() => setTab(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {canRead && (
            <Link
              className="text-link"
              href={`/admin/inbox?formId=${saved.id}`}
            >
              <Icon name="mail" />
              View responses
            </Link>
          )}
        </div>
        <div
          id="form-panel-build"
          role="tabpanel"
          aria-labelledby="form-tab-build"
          hidden={tab !== "build"}
        >
          <FormBuildPanel
            draft={draft}
            disabled={disabled}
            selected={selected}
            onSelect={setSelected}
            onChange={change}
            onUpdate={updateField}
            onMove={moveField}
            onRemove={removeField}
            onDuplicate={duplicateField}
            onAdd={addField}
            onFollowUp={addFollowUp}
          />
        </div>
        <div
          id="form-panel-design"
          role="tabpanel"
          aria-labelledby="form-tab-design"
          hidden={tab !== "design"}
        >
          <FormDesignPanel
            draft={draft}
            disabled={disabled}
            onChange={change}
          />
        </div>
        {canSettings && (
          <div
            id="form-panel-emails"
            role="tabpanel"
            aria-labelledby="form-tab-emails"
            hidden={tab !== "emails"}
          >
            <ScopedEmailTemplates
              key={saved.id}
              target={{ kind: "form", id: saved.id }}
              onDirtyChange={setEmailDirty}
            />
          </div>
        )}
        {canSettings && (
          <div
            id="form-panel-settings"
            role="tabpanel"
            aria-labelledby="form-tab-settings"
            hidden={tab !== "settings"}
          >
            <div className="form-settings-layout">
              <FormSettingsPanel
                formId={saved.id}
                archived={saved.archived}
                registration={saved.kind === "registration"}
                canReview={saved.event?.canReadSubmissions}
              />
            </div>
          </div>
        )}
        <div
          id="form-panel-share"
          role="tabpanel"
          aria-labelledby="form-tab-share"
          hidden={tab !== "share"}
        >
          <FormSharePanel
            form={saved}
            dirty={dirty}
            busy={busy}
            canPlace={user.capabilities.includes("cms.edit")}
          />
        </div>
      </div>
    </div>
  );
}

export function FormBuilder({ formId }: { formId: string }) {
  const [reloadKey, setReloadKey] = useState(0);
  return (
    <LoadedBuilder
      key={reloadKey}
      formId={formId}
      reload={() => setReloadKey((value) => value + 1)}
    />
  );
}

function LoadedBuilder({
  formId,
  reload,
}: {
  formId: string;
  reload: () => void;
}) {
  const { data, error } = useResource<FormDto>(`/api/admin/forms/${formId}`);
  return error ? (
    <Notice>{error}</Notice>
  ) : data ? (
    <Builder initial={data} reload={reload} />
  ) : (
    <Loading />
  );
}
