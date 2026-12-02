"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { confirmDiscard } from "@/ui/confirm";
import { collectionEditorHref } from "@/ui/collection-return";
import { ApiError, errorMessage, request, useResource } from "@/ui/api";
import { Dialog, DialogActions } from "@/ui/dialog";
import { Notice } from "@/ui/primitives";
import { ChoiceCards, Disclosure } from "@/ui/settings-widgets";
import { TimeZonePicker, timeZoneLabel } from "@/ui/time-zone-picker";
import {
  createEventSchema,
  type EventFields as Fields,
  type EventSummary,
  type ManagerOption,
} from "../event_schemas";
import {
  eventPresets,
  type EventTemplateReview,
  type EventTemplateSelection,
} from "../event_templates";
import type { EventModuleKey } from "../event_modules";
import { EventFeaturePicker } from "./event-feature-picker";
import { EventCopyPicker } from "./event-copy-picker";
import { EventDateTile } from "./event-date-tile";
import { eventWhenLine, fromLocalInput, toLocalInput } from "./event-when";

type Start = keyof typeof eventPresets | "copy";
const starts: { value: Start; label: string; description: string }[] = [
  {
    value: "simple",
    label: "Simple event",
    description: "A page for a meeting or gathering.",
  },
  {
    value: "networking",
    label: "Networking",
    description: "A page with free sign-up.",
  },
  {
    value: "fundraiser",
    label: "Fundraiser",
    description: "A page with a gallery, sponsors and an enquiry form.",
  },
  {
    value: "copy",
    label: "Copy an event",
    description: "Start from one you ran before.",
  },
];
const audiences: {
  value: Fields["visibility"];
  label: string;
  description: string;
}[] = [
  {
    value: "private",
    label: "Team only",
    description: "Only people working on the event.",
  },
  {
    value: "unlisted",
    label: "Link only",
    description: "Anyone who has the link.",
  },
  {
    value: "public",
    label: "On the website",
    description: "Listed with your other events.",
  },
];
type Problems = Partial<
  Record<"title" | "startsAt" | "endsAt" | "copy", string>
>;

/** What is wrong with one field, announced and tied to it, outside its label. */
function Problem({ id, text }: { id: string; text?: string }) {
  return text ? (
    <span id={id} className="event-create-problem" role="alert">
      {text}
    </span>
  ) : null;
}

function copied(review: EventTemplateReview) {
  const count = (items: unknown[], one: string) =>
    items.length
      ? [`${items.length} ${one}${items.length === 1 ? "" : "s"}`]
      : [];
  return [
    ...count(review.pages, "page"),
    ...count(review.forms, "form"),
    ...count(review.packages, "package"),
    ...count(review.prizes, "prize"),
  ];
}

function preview(body: string) {
  return request<EventTemplateReview>("/api/admin/events/template-preview", {
    method: "POST",
    body,
  });
}
const copyChanged =
  "The event you are copying has changed. Check what is copied, then create it.";

export function EventCreateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { data, error } = useResource<{ managers: ManagerOption[] }>(
    "/api/admin/events/managers",
  );
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [value, setValue] = useState<Fields>({
    title: "",
    description: "",
    startsAt: "",
    endsAt: null,
    timezone: device,
    venue: "",
    visibility: "private",
  });
  const [start, setStart] = useState<Start>("simple");
  const [tools, setTools] = useState<EventModuleKey[]>([
    ...eventPresets.simple.features,
  ]);
  const [source, setSource] = useState("");
  // The copy preview on screen. Its token only fits the exact input in `key`.
  const [shown, setShown] = useState<{
    key: string;
    source: string;
    review: EventTemplateReview;
  }>();
  const previewRun = useRef(0);
  const [manager, setManager] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [problems, setProblems] = useState<Problems>({});
  const [dirty, setDirty] = useState(false);
  const attempt = useRef<{ key: string; requestId: string }>(undefined);
  const name = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const managerUserId =
    manager || data?.managers.find((person) => person.isCurrent)?.userId || "";
  const managerName = data?.managers.find(
    (person) => person.userId === managerUserId,
  );
  function set<K extends keyof Fields>(key: K, next: Fields[K]) {
    setValue((current) => ({ ...current, [key]: next }));
    setDirty(true);
    setProblem(undefined);
    // Only the edited field's problem goes; the two dates are checked together.
    setProblems((current) => {
      const rest = { ...current };
      if (key === "title") delete rest.title;
      if (key === "startsAt" || key === "endsAt") {
        delete rest.startsAt;
        delete rest.endsAt;
      }
      return rest;
    });
  }
  function selection(): EventTemplateSelection {
    return start === "copy"
      ? { kind: "copy", id: source }
      : { kind: "preset", id: start, selectedModules: tools };
  }
  /** Shows what a copy of this event brings along, as soon as it is chosen. */
  async function showCopy(sourceId: string) {
    const run = ++previewRun.current;
    setShown(undefined);
    const fields = { ...value, managerUserId };
    const real = createEventSchema.safeParse(fields);
    // Before the name and date are typed, placeholders still show the copy.
    const event = real.success
      ? real
      : createEventSchema.safeParse({
          ...fields,
          title: value.title.trim().length < 2 ? "New event" : value.title,
          startsAt: value.startsAt || new Date().toISOString(),
          endsAt: null,
        });
    if (!sourceId || !event.success) return;
    const key = JSON.stringify({
      event: event.data,
      template: { kind: "copy" as const, id: sourceId },
    });
    try {
      const review = await preview(key);
      if (run === previewRun.current)
        setShown({ key, source: sourceId, review });
      return review;
    } catch (cause) {
      if (run === previewRun.current)
        setProblems((current) => ({
          ...current,
          copy:
            cause instanceof ApiError && [403, 404].includes(cause.status)
              ? "You can't copy this event."
              : errorMessage(cause),
        }));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found: Problems = {};
    if (value.title.trim().length < 2) found.title = "Give the event a name.";
    if (!value.startsAt) found.startsAt = "Choose when it starts.";
    else if (value.endsAt && new Date(value.endsAt) <= new Date(value.startsAt))
      found.endsAt = "The end must be after the start.";
    if (start === "copy" && !source) found.copy = "Choose the event to copy.";
    setProblems(found);
    setProblem(undefined);
    const first = Object.keys(found)[0];
    if (first) {
      form.current
        ?.querySelector<HTMLElement>(`[data-field="${first}"]`)
        ?.focus();
      return;
    }
    const parsed = createEventSchema.safeParse({ ...value, managerUserId });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the event details.");
      return;
    }
    setBusy(true);
    const input = { event: parsed.data, template: selection() };
    const key = JSON.stringify(input);
    let sent: string | undefined;
    try {
      // Trying the same event again after a failure never creates a second one.
      if (attempt.current?.key !== key)
        attempt.current = { key, requestId: crypto.randomUUID() };
      // A copy is created from the preview on screen, so its token is sent as is.
      let review =
        start === "copy" && shown?.key === key ? shown.review : undefined;
      if (!review) {
        // The server checks the saved starting point again before anything is created.
        review = await preview(key);
        if (start === "copy") {
          const seen = shown?.source === source ? shown : undefined;
          // The details were edited after the copy was shown. Asking again with
          // the details it was shown for proves the source is still the same.
          const again = seen && (await preview(seen.key));
          previewRun.current += 1;
          if (!seen || !again || again.token !== seen.review.token) {
            // Nothing is created from a copy the person has not seen as it is now.
            setShown(
              seen && again
                ? { ...seen, review: again }
                : { key, source, review },
            );
            setProblem(
              seen ? copyChanged : "Check what is copied, then create it.",
            );
            setBusy(false);
            return;
          }
          setShown({ key, source, review });
        }
      }
      sent = review.token;
      const draft = await request<EventSummary>(
        "/api/admin/events/from-template",
        {
          method: "POST",
          body: JSON.stringify({
            ...input,
            requestId: attempt.current.requestId,
            reviewToken: review.token,
            confirmed: true,
          }),
        },
      );
      router.push(
        collectionEditorHref(`/admin/events/${draft.id}`, "/admin/events"),
      );
    } catch (cause) {
      if (
        start === "copy" &&
        sent &&
        cause instanceof ApiError &&
        cause.status === 409
      ) {
        // Nothing was created. A source that changed is said so and shown again.
        const now = await showCopy(source);
        setProblem(
          now && now.token !== sent ? copyChanged : errorMessage(cause),
        );
      } else setProblem(errorMessage(cause));
      setBusy(false);
    }
  }
  const copyTools =
    shown?.source === source
      ? shown.review.modules
          .filter((module) => module.state === "enabled")
          .map((module) => module.key)
      : [];
  const copyItems = shown?.source === source ? copied(shown.review) : [];
  const line = [
    eventWhenLine(value) || "Pick a date",
    ...(value.venue.trim() ? [value.venue.trim()] : []),
  ].join(" · ");
  return (
    <Dialog
      title="New event"
      size="large"
      onClose={onClose}
      initialFocusRef={name}
      canClose={async () =>
        !busy && (!dirty || (await confirmDiscard("Close without saving?")))
      }
      actions={
        <DialogActions>
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={async () => {
              if (!dirty || (await confirmDiscard("Close without saving?")))
                onClose();
            }}
          >
            Cancel
          </button>
          <button
            form="event-create-form"
            className="button button-accent"
            disabled={busy || !data}
          >
            {busy ? "Creating…" : "Create event"}
          </button>
        </DialogActions>
      }
    >
      <form
        id="event-create-form"
        ref={form}
        className="event-create"
        onSubmit={submit}
        aria-busy={busy}
        noValidate
      >
        <div className="event-create-preview" aria-hidden="true">
          <EventDateTile event={value} />
          <div>
            <strong className={value.title.trim() ? undefined : "is-empty"}>
              {value.title.trim() || "Your new event"}
            </strong>
            <span>{line}</span>
          </div>
          <span className="admin-status admin-status-warning">Draft</span>
        </div>
        {(problem || error) && <Notice>{problem ?? error}</Notice>}
        <fieldset className="form-stack event-create-fields" disabled={busy}>
          <div className="event-create-field">
            <label>
              Event name
              <input
                ref={name}
                data-field="title"
                maxLength={160}
                value={value.title}
                aria-invalid={Boolean(problems.title)}
                aria-describedby={
                  problems.title && "event-create-title-problem"
                }
                onChange={(event) => set("title", event.target.value)}
              />
            </label>
            <Problem id="event-create-title-problem" text={problems.title} />
          </div>
          <div className="form-pair">
            <div className="event-create-field">
              <label>
                Start time
                <input
                  type="datetime-local"
                  data-field="startsAt"
                  value={toLocalInput(value.startsAt)}
                  aria-invalid={Boolean(problems.startsAt)}
                  aria-describedby={
                    problems.startsAt && "event-create-start-problem"
                  }
                  onChange={(event) =>
                    set("startsAt", fromLocalInput(event.target.value))
                  }
                />
              </label>
              <Problem
                id="event-create-start-problem"
                text={problems.startsAt}
              />
            </div>
            <div className="event-create-field">
              <label>
                End time (optional)
                <input
                  type="datetime-local"
                  data-field="endsAt"
                  value={toLocalInput(value.endsAt)}
                  aria-invalid={Boolean(problems.endsAt)}
                  aria-describedby={
                    problems.endsAt && "event-create-end-problem"
                  }
                  onChange={(event) =>
                    set("endsAt", fromLocalInput(event.target.value) || null)
                  }
                />
              </label>
              <Problem id="event-create-end-problem" text={problems.endsAt} />
            </div>
          </div>
          {value.timezone !== device && (
            <p className="field-help">
              Type times as they are on this device ({timeZoneLabel(device)}).
            </p>
          )}
          <label>
            Venue
            <input
              maxLength={300}
              value={value.venue}
              onChange={(event) => set("venue", event.target.value)}
            />
          </label>
          <ChoiceCards
            legend="Start from"
            name="event-start"
            compact
            value={start}
            options={starts}
            onChange={(next) => {
              setStart(next);
              setDirty(true);
              setProblems(({ title, startsAt, endsAt }) => ({
                title,
                startsAt,
                endsAt,
              }));
              if (next !== "copy") setTools([...eventPresets[next].features]);
              else if (source) void showCopy(source);
            }}
          />
          {start === "copy" ? (
            <>
              <EventCopyPicker
                value={source}
                problem={problems.copy}
                onChange={(id) => {
                  setSource(id);
                  setDirty(true);
                  setProblems(({ title, startsAt, endsAt }) => ({
                    title,
                    startsAt,
                    endsAt,
                  }));
                  void showCopy(id);
                }}
              />
              {copyTools.length > 0 && (
                <EventFeaturePicker selected={copyTools} />
              )}
              <p className="field-help" role="status">
                {copyItems.length
                  ? `Copies ${copyItems.join(", ")}, not people or responses.`
                  : "Copies its pages, forms, packages and prizes, not people or responses."}
              </p>
            </>
          ) : (
            <EventFeaturePicker
              selected={tools}
              onChange={(next) => {
                setTools(next);
                setDirty(true);
              }}
            />
          )}
          <Disclosure
            summary={`More options: ${
              audiences.find((item) => item.value === value.visibility)?.label
            } · ${managerName?.isCurrent ? "managed by you" : (managerName?.name ?? "no manager")}`}
          >
            <label>
              Description
              <textarea
                rows={3}
                maxLength={5000}
                value={value.description}
                onChange={(event) => set("description", event.target.value)}
              />
            </label>
            <ChoiceCards
              legend="Who can see it once published"
              name="event-visibility"
              compact
              value={value.visibility}
              options={audiences}
              onChange={(next) => set("visibility", next)}
            />
            <div className="form-pair">
              <label>
                Responsible manager
                <select
                  value={managerUserId}
                  onChange={(event) => {
                    setManager(event.target.value);
                    setDirty(true);
                  }}
                >
                  <option value="" disabled>
                    Choose a manager
                  </option>
                  {data?.managers.map((person) => (
                    <option key={person.userId} value={person.userId}>
                      {person.name}
                      {person.isCurrent ? " (You)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <TimeZonePicker
                label="Time zone"
                value={value.timezone}
                onChange={(zone) => set("timezone", zone)}
              />
            </div>
          </Disclosure>
        </fieldset>
      </form>
    </Dialog>
  );
}
