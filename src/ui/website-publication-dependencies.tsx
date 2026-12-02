"use client";
import Image from "next/image";
import type { ReactNode } from "react";
import type { WebsitePublicationReview } from "@/features/cms/website_publication";
import { DraftPreview } from "@/features/forms/ui/form-edit-panels";

type Form = WebsitePublicationReview["forms"][number];
type File = WebsitePublicationReview["images"][number];

export const formKey = (id: string) => `form:${id}`;
export const fileKey = (id: string) => `file:${id}`;

/** Forms that still need a decision; forms already public with no changes need none. */
export function publicationForms(review: WebsitePublicationReview) {
  return review.forms.filter((form) => form.status !== "published");
}

/** A form or file the owner may publish with the website, and its saved version. */
export function publicationChoices(review: WebsitePublicationReview) {
  return new Map<string, string>([
    ...review.forms.flatMap((form): [string, string][] =>
      form.canPublish &&
      form.expectedRevision &&
      (form.status === "draft" || form.status === "changes")
        ? [[formKey(form.id), String(form.expectedRevision)]]
        : [],
    ),
    ...review.images.flatMap((file): [string, string][] =>
      file.id && file.canPublish && file.expectedRevision
        ? [[fileKey(file.id), file.expectedRevision]]
        : [],
    ),
  ]);
}

/** Ticked to begin with: what the website needs. New questions for a public form are opt-in. */
export function publicationDefaults(review: WebsitePublicationReview) {
  const choices = publicationChoices(review);
  return [
    ...review.forms.flatMap((form) =>
      form.status === "draft" ? [formKey(form.id)] : [],
    ),
    ...review.images.flatMap((file) => (file.id ? [fileKey(file.id)] : [])),
  ].filter((key) => choices.has(key));
}

/** True while something the website needs is not going live with it. */
export function publicationHeld(
  review: WebsitePublicationReview,
  included: (key: string) => boolean,
) {
  return (
    review.forms.some(
      (form) =>
        form.status === "unavailable" ||
        (form.status === "draft" && !included(formKey(form.id))),
    ) || review.images.some((file) => !file.id || !included(fileKey(file.id)))
  );
}

const usedOn = (uses: { label: string }[]) =>
  uses.length > 1
    ? `${uses[0].label} +${uses.length - 1} more`
    : (uses[0]?.label ?? "this website");

function Line({
  name,
  label,
  about,
  note,
  checked,
  disabled,
  thumbnail,
  onChange,
}: {
  name: string;
  label?: string;
  about: string;
  note?: string;
  checked: boolean;
  disabled: boolean;
  thumbnail?: ReactNode;
  onChange?: (checked: boolean) => void;
}) {
  const copy = (
    <span className="publication-item-copy">
      <strong>{name}</strong>
      <small>{about}</small>
    </span>
  );
  return (
    <li className="publication-item">
      {label ? (
        <label>
          <input
            type="checkbox"
            aria-label={label}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange?.(event.target.checked)}
          />
          {copy}
          {thumbnail}
        </label>
      ) : (
        <div className="publication-item-fixed">{copy}</div>
      )}
      {note && <p className="publication-item-note">{note}</p>}
    </li>
  );
}

/** The forms and private files that go live with the website, one line each. */
export function WebsitePublicationItems({
  review,
  included,
  changed,
  busy,
  onToggle,
}: {
  review: WebsitePublicationReview;
  included: (key: string) => boolean;
  changed: (key: string) => boolean;
  busy: boolean;
  onToggle: (key: string, checked: boolean) => void;
}) {
  const forms = publicationForms(review);
  if (!forms.length && !review.images.length) return null;
  const formNote = (form: Form, on: boolean) => {
    if (form.status === "unavailable")
      return `Restore this form or remove it from ${usedOn(form.uses)}.`;
    if (!form.canPublish)
      return form.status === "changes"
        ? "Visitors keep the current questions."
        : "Ask someone who can publish forms.";
    if (on) return undefined;
    if (changed(formKey(form.id)))
      return "Changed since you opened this. Tick to include it.";
    return form.status === "changes"
      ? "Visitors keep the current questions."
      : `${usedOn(form.uses)} needs this form. Tick it to publish.`;
  };
  const fileNote = (file: File, on: boolean) => {
    if (!file.id || file.status === "unavailable")
      return "Replace or remove this file where it is used.";
    if (!file.canPublish || !file.expectedRevision)
      return "Ask someone who manages media.";
    if (on) return undefined;
    return changed(fileKey(file.id))
      ? "Changed since you opened this. Tick to include it."
      : "The website needs this file. Tick it to publish.";
  };
  return (
    <section className="publication-items" aria-label="Also published">
      <h3>Also published</h3>
      <ul>
        {forms.map((form) => {
          const key = formKey(form.id);
          const on = included(key);
          return (
            <Line
              key={key}
              name={form.title}
              label={
                form.status === "unavailable"
                  ? undefined
                  : `Publish form: ${form.title}`
              }
              about={`${form.status === "changes" ? "Form with new questions" : "Form"} · used on ${usedOn(form.uses)}`}
              note={formNote(form, on)}
              checked={on}
              disabled={busy || !form.canPublish}
              onChange={(checked) => onToggle(key, checked)}
            />
          );
        })}
        {review.images.map((file, index) => {
          const key = file.id ? fileKey(file.id) : `missing:${index}`;
          const on = Boolean(file.id) && included(key);
          return (
            <Line
              key={key}
              name={file.name}
              label={file.id ? `Make public: ${file.name}` : undefined}
              about={`Private file · used in ${usedOn(file.uses)}`}
              note={fileNote(file, on)}
              checked={on}
              disabled={busy || !file.canPublish || !file.expectedRevision}
              thumbnail={
                file.id &&
                file.kind === "image" && (
                  <Image
                    className="publication-item-image"
                    src={`/media/${file.id}`}
                    alt=""
                    width={40}
                    height={40}
                    unoptimized
                    data-private
                  />
                )
              }
              onChange={(checked) => onToggle(key, checked)}
            />
          );
        })}
      </ul>
    </section>
  );
}

/** Folded detail: every page and part, the forms' questions and the files. */
export function WebsitePublicationDetails({
  review,
  locale,
}: {
  review: WebsitePublicationReview;
  locale: string;
}) {
  const menu = review.scope === "menu";
  return (
    <details className="publication-details">
      <summary>Details</summary>
      <ul className="publication-details-list">
        {review.pages.map((item) => (
          <li key={item.id}>
            <span>{item.title}</span>
            <small>
              {item.kind === "header"
                ? "Header · "
                : item.kind === "footer"
                  ? "Footer · "
                  : ""}
              {menu
                ? "Menu link"
                : item.changed
                  ? "Saved changes"
                  : "No changes"}
            </small>
            {item.kind === "page" && (
              <a
                className="text-link"
                href={`/admin/website/preview?locale=${locale}&pageId=${encodeURIComponent(item.id)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Preview ${item.title}`}
              >
                Preview
              </a>
            )}
          </li>
        ))}
        {review.images.map(
          (file) =>
            file.id && (
              <li key={file.id}>
                <span>{file.name}</span>
                <small>
                  {file.metadata?.alt
                    ? `Private file · ${file.metadata.alt}`
                    : "Private file"}
                </small>
                <a
                  className="text-link"
                  href={`/media/${file.id}`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${file.name}`}
                >
                  Open
                </a>
              </li>
            ),
        )}
      </ul>
      {!review.pages.length && <p>This menu has no linked website pages.</p>}
      {publicationForms(review).map(
        (form) =>
          form.definition && (
            <details className="publication-form-questions" key={form.id}>
              <summary>Questions in {form.title}</summary>
              <DraftPreview definition={form.definition} embedded />
            </details>
          ),
      )}
    </details>
  );
}
