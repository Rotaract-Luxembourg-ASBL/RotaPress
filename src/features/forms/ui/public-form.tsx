"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { PublicFormDto, SubmissionReceipt } from "../form_types";
import {
  ApiError,
  type CurrentUser,
  errorMessage,
  request,
  useResource,
} from "@/ui/api";
import { Loading, Notice } from "@/ui/primitives";
import { Icon } from "@/ui/icon";
import { useMemberPortal } from "@/ui/public-account-link";
import { ErrorSummary, useAnswerErrors } from "./form-errors";
import { PublicFields, visibleFields, type FormAnswers } from "./public-fields";
import { isContentElement } from "../form_elements";
import {
  appearanceAttributes,
  FormProgress,
  visibleFormPages,
} from "./form-pages";
import {
  HiddenCheckField,
  ScriptRequiredNote,
  useScriptsRunning,
} from "./submission-check-field";
import { useSubmissionCheck } from "./use-submission-check";

type PublicFormProps = {
  form: PublicFormDto;
  headingLevel?: 1 | 2;
  onSubmitted?: (receipt: SubmissionReceipt) => void;
  signInReturnTo?: string;
};

type SubmittedResponse = {
  versionId: string;
  requestId: string;
  answers: FormAnswers;
};

/** The confirmation takes focus, so it is seen and read out after sending. */
function Received({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="forms-success" role="status" tabIndex={-1} ref={ref}>
      <Icon name="check" />
      <p>{message}</p>
    </div>
  );
}

function FormEntry({ form, headingLevel = 2, onSubmitted }: PublicFormProps) {
  const memberPortal = useMemberPortal();
  const [answers, setAnswers] = useState<FormAnswers>({});
  const idPrefix = useId();
  const validation = useAnswerErrors(form.definition.fields, answers);
  const [pageId, setPageId] = useState("first");
  const pages = visibleFormPages(form.definition, answers);
  const pageIndex = Math.max(
    0,
    pages.findIndex((page) => page.id === pageId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [receipt, setReceipt] = useState<SubmissionReceipt>();
  const [uncertain, setUncertain] = useState(false);
  const requestId = useRef<string | null>(null);
  const originalResponse = useRef<SubmittedResponse | null>(null);
  const sending = useRef(false);
  const extraField = useRef<HTMLInputElement>(null);
  const scriptsRunning = useScriptsRunning();
  const registration = form.kind === "registration";
  const { start: startCheck, prepare: prepareCheck } = useSubmissionCheck(
    registration ? "registration" : "form",
    (registration ? form.eventId : undefined) ?? form.id,
  );
  const Heading = headingLevel === 1 ? "h1" : "h2";

  // The spam check is solved in the background while the person answers.
  useEffect(() => {
    requestId.current ??= crypto.randomUUID();
    startCheck(requestId.current);
  }, [startCheck]);

  function startNewResponse() {
    requestId.current = crypto.randomUUID();
    originalResponse.current = null;
    setUncertain(false);
    startCheck(requestId.current);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A response already sent is retried exactly as it was, so it is not rechecked.
    if (!uncertain && !validation.check(pages[pageIndex].fields)) return;
    if (!uncertain && pageIndex < pages.length - 1) {
      setPageId(pages[pageIndex + 1].id);
      return;
    }
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    requestId.current ??= crypto.randomUUID();
    const response = originalResponse.current ?? {
      versionId: form.versionId,
      requestId: requestId.current,
      answers: Object.fromEntries(
        visibleFields(form.definition.fields, answers)
          .filter((field) => !isContentElement(field.type))
          .map((field) => [
            field.id,
            answers[field.id] ??
              (field.type === "multiselect"
                ? []
                : field.type === "checkbox" || field.type === "consent"
                  ? false
                  : ""),
          ]),
      ),
    };
    let check: { token: string; proof: string };
    try {
      check = await prepareCheck(response.requestId);
    } catch (cause) {
      // Nothing was sent, so an earlier response's state is unchanged.
      setError(errorMessage(cause));
      sending.current = false;
      setBusy(false);
      return;
    }
    let accepted: SubmissionReceipt | undefined;
    try {
      accepted = await request<SubmissionReceipt>(
        registration
          ? `/api/events/${form.eventId}/registration`
          : `/api/forms/${form.id}/submit`,
        {
          method: "POST",
          body: JSON.stringify({
            ...response,
            check: { ...check, extra: extraField.current?.value ?? "" },
          }),
        },
      );
      setReceipt(accepted);
      originalResponse.current = null;
      setUncertain(false);
    } catch (cause) {
      setError(errorMessage(cause));
      // A fresh check for the same response key is ready for the next try.
      startCheck(response.requestId);
      const definitelyRejected =
        cause instanceof ApiError && cause.status >= 400 && cause.status < 500;
      // A later rejection cannot resolve an earlier ambiguous attempt. Preserve
      // its exact content and key until a receipt or deliberate edit decision.
      if (originalResponse.current || !definitelyRejected) {
        originalResponse.current = response;
        setUncertain(true);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (accepted) onSubmitted?.(accepted);
  }

  function editResponse() {
    if (
      sending.current ||
      !window.confirm(
        "The earlier response may already have been received. Editing starts a new response and could create a duplicate. Continue?",
      )
    )
      return;
    startNewResponse();
    setError(undefined);
  }

  return (
    <section
      className="forms-public"
      {...appearanceAttributes(form.definition)}
    >
      <Heading>{form.definition.title}</Heading>
      {form.definition.description && (
        <p className="forms-public-description">
          {form.definition.description}
        </p>
      )}
      {receipt ? (
        <div>
          <Received
            message={receipt.message || form.definition.successMessage}
          />
          {form.kind === "membership" ? (
            <p>
              Your application is subject to human review. Sending this form
              does not grant staff access or automatically approve membership.{" "}
              {memberPortal && (
                <Link href="/membership" className="text-link">
                  View membership status
                </Link>
              )}
            </p>
          ) : form.kind === "registration" ? (
            <Link href="/registrations" className="text-link">
              My registrations
            </Link>
          ) : (
            <button
              type="button"
              className="button button-outline"
              onClick={() => {
                setReceipt(undefined);
                validation.reset();
                setAnswers({});
                setPageId("first");
                startNewResponse();
              }}
            >
              Send another message
            </button>
          )}
        </div>
      ) : (
        <form className="form-stack" onSubmit={submit} noValidate>
          {error && (
            <Notice>
              {uncertain
                ? "We could not confirm whether your response was received. Retry the original response to check safely. "
                : "Your entered answers are still here. "}
              {error}
            </Notice>
          )}
          <FormProgress pages={pages} index={pageIndex} />
          {validation.attempted && !uncertain && (
            <ErrorSummary
              errors={validation.errors}
              fields={form.definition.fields}
              pageIds={pages[pageIndex].fields}
              idPrefix={idPrefix}
              summaryRef={validation.summary}
            />
          )}
          <PublicFields
            fields={form.definition.fields}
            shownIds={pages[pageIndex].fields}
            layout={form.definition.layout}
            answers={answers}
            onChange={(id, value) => setAnswers({ ...answers, [id]: value })}
            disabled={busy || uncertain}
            errors={uncertain ? {} : validation.errors}
            onBlur={validation.touch}
            idPrefix={idPrefix}
          />
          <HiddenCheckField inputRef={extraField} />
          <ScriptRequiredNote />
          {form.kind === "membership" && (
            <p className="field-help">
              Applications are reviewed by the club. Submitting this form does
              not automatically approve membership.
            </p>
          )}
          <div className="forms-actions">
            {pageIndex > 0 && (
              <button
                type="button"
                className="button button-outline"
                disabled={busy || uncertain}
                onClick={() => setPageId(pages[pageIndex - 1].id)}
              >
                Back
              </button>
            )}
            <button
              className="button button-accent"
              disabled={busy || !scriptsRunning}
            >
              {busy
                ? "Sending…"
                : uncertain
                  ? "Retry response"
                  : pageIndex < pages.length - 1
                    ? "Continue"
                    : form.definition.submitLabel}
            </button>
            {uncertain && (
              <button
                type="button"
                className="button button-outline"
                disabled={busy}
                onClick={editResponse}
              >
                Edit response
              </button>
            )}
          </div>
          <p className="field-help forms-account-note">
            Signed in? This response is also kept in your account history.
          </p>
        </form>
      )}
    </section>
  );
}

function MembershipEntry({
  form,
  headingLevel,
  onSubmitted,
  signInReturnTo,
}: PublicFormProps) {
  const { data, error } = useResource<CurrentUser>("/api/me");
  const Heading = headingLevel === 1 ? "h1" : "h2";
  if (error) return <Notice>{error}</Notice>;
  if (!data)
    return (
      <>
        <Loading />
        <ScriptRequiredNote />
      </>
    );
  if (!data.actor)
    return (
      <section className="forms-public">
        <Heading>{form.definition.title}</Heading>
        <p className="forms-public-description">
          {form.kind === "registration"
            ? "Verify your email to reserve your place. Registration does not apply for club membership."
            : "Verify your email before sending a membership application. The club reviews applications separately."}
        </p>
        <Link
          className="button button-accent"
          href={`/sign-in?next=${encodeURIComponent(signInReturnTo ?? (form.kind === "registration" ? `/events/${form.eventId}/en/registration` : `/forms/${form.id}`))}`}
        >
          {form.kind === "registration"
            ? "Sign in to register"
            : "Sign in to apply"}
        </Link>
      </section>
    );
  return (
    <FormEntry
      form={form}
      headingLevel={headingLevel}
      onSubmitted={onSubmitted}
    />
  );
}

export function PublicFormContent({
  form,
  headingLevel,
  onSubmitted,
  signInReturnTo,
}: PublicFormProps) {
  return ["membership", "registration"].includes(form.kind) ? (
    <MembershipEntry
      form={form}
      headingLevel={headingLevel}
      onSubmitted={onSubmitted}
      signInReturnTo={signInReturnTo}
    />
  ) : (
    <FormEntry
      form={form}
      headingLevel={headingLevel}
      onSubmitted={onSubmitted}
    />
  );
}

export function PublicForm({
  formId,
  headingLevel,
  onSubmitted,
}: {
  formId: string;
  headingLevel?: 1 | 2;
  onSubmitted?: (receipt: SubmissionReceipt) => void;
}) {
  const { data, error } = useResource<PublicFormDto>(`/api/forms/${formId}`);
  return error ? (
    <Notice>{error}</Notice>
  ) : data ? (
    <PublicFormContent
      key={data.versionId}
      form={data}
      headingLevel={headingLevel}
      onSubmitted={onSubmitted}
    />
  ) : (
    <>
      <Loading />
      <ScriptRequiredNote />
    </>
  );
}
