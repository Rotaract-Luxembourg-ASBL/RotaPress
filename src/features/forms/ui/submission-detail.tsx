"use client";
import { confirmDialog } from "@/ui/confirm";
import { answerText } from "../form_elements";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import type { FormDto, SubmissionDto } from "../form_types";
import { submissionStatuses, type SubmissionStatus } from "../form_schemas";
import { useCurrentUser } from "@/ui/admin-shell";
import { errorMessage, request, useResource } from "@/ui/api";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import { alertStatusNames, responseStatusNames } from "./response-status";

function Detail({
  initial,
  formId,
  reload,
}: {
  initial: SubmissionDto;
  formId: string;
  reload: () => void;
}) {
  const router = useRouter();
  const requestedReturn = useSearchParams().get("returnTo");
  const returnTo =
    requestedReturn === `/admin/forms/${formId}/submissions` ||
    requestedReturn?.startsWith(`/admin/forms/${formId}/submissions?`) ||
    requestedReturn === "/admin/inbox" ||
    requestedReturn?.startsWith("/admin/inbox?")
      ? requestedReturn
      : `/admin/inbox?formId=${formId}`;
  const user = useCurrentUser();
  const [submission, setSubmission] = useState(initial);
  const [status, setStatus] = useState(initial.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const { data: form } = useResource<FormDto>(`/api/admin/forms/${formId}`);
  const canManage = form?.event
    ? form.event.canReadSubmissions
    : user.capabilities.includes("submissions.manage");

  async function saveStatus() {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const next = await request<SubmissionDto>(
        `/api/admin/forms/submissions/${submission.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status, expectedVersion: submission.version }),
        },
      );
      setSubmission(next);
      setStatus(next.status);
      setMessage("Review status saved.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (
      !(await confirmDialog({
        title: "Delete this response for good?",
        line: "Its email alert records are deleted too. This cannot be undone.",
        confirmLabel: "Delete permanently",
        tone: "danger",
      }))
    )
      return;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      await request(`/api/admin/forms/submissions/${submission.id}`, {
        method: "DELETE",
        body: JSON.stringify({ confirm: true }),
      });
      router.replace(returnTo);
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  async function retry() {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const next = await request<SubmissionDto>(
        `/api/admin/forms/submissions/${submission.id}/retry`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setSubmission(next);
      const queued = next.delivery.filter(
        (delivery) =>
          delivery.status === "pending" || delivery.status === "processing",
      ).length;
      setMessage(
        queued > 0
          ? `${queued} ${queued === 1 ? "email is" : "emails are"} waiting to be sent again.`
          : "None of the failed emails can be sent again with the form's current Settings. Check who is alerted and whether the thank-you email is on.",
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="Response"
        title={submission.formTitle}
        description={`Received ${new Date(submission.receivedAt).toLocaleString()}`}
      >
        <Link href={returnTo} className="button button-outline">
          Back to responses
        </Link>
      </PageHeading>
      {error && (
        <Notice>
          {error}{" "}
          <button
            type="button"
            className="inline-button"
            disabled={busy}
            onClick={reload}
          >
            Reload response
          </button>
        </Notice>
      )}
      {message && <Notice kind="success">{message}</Notice>}
      <div className="forms-workspace">
        <section className="panel">
          <h2>Answers</h2>
          <p className="field-help">
            Questions and consent wording are shown as they were when this was
            sent (version {submission.versionNumber} of the form).
          </p>
          {submission.applicant && (
            <div className="forms-notification-state">
              <strong>Verified applicant</strong>
              <p>
                {submission.applicant.name} · {submission.applicant.email}
              </p>
              <p>
                Membership at submission:{" "}
                {submission.membershipStatus ?? "pending"}. Changing the status
                of this response does not approve membership.
              </p>
              <Link href="/admin/members" className="text-link">
                Review membership separately
              </Link>
            </div>
          )}
          {submission.definition.fields
            .filter((field) => Object.hasOwn(submission.answers, field.id))
            .map((field) => (
              <dl className="forms-answer" key={field.id}>
                <dt>
                  {field.label}
                  {field.type === "consent" ? " · Consent" : ""}
                  {field.description && <p>{field.description}</p>}
                </dt>
                <dd>
                  {answerText(submission.answers[field.id]) || "No answer"}
                </dd>
              </dl>
            ))}
        </section>
        <div className="forms-builder-main">
          <section className="panel form-stack">
            <h2>Review</h2>
            {canManage ? (
              <>
                <label>
                  Review status
                  <select
                    value={status}
                    disabled={busy}
                    onChange={(event) =>
                      setStatus(event.target.value as SubmissionStatus)
                    }
                  >
                    {submissionStatuses.map((value) => (
                      <option key={value} value={value}>
                        {responseStatusNames[value]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="button button-outline"
                  disabled={busy || status === submission.status}
                  onClick={saveStatus}
                >
                  Save status
                </button>
              </>
            ) : (
              <p>Status: {responseStatusNames[submission.status]}</p>
            )}
            {canManage && form?.kind !== "registration" && (
              <button
                type="button"
                className="inline-button forms-delete"
                disabled={busy}
                onClick={remove}
              >
                Delete response permanently
              </button>
            )}
          </section>
          <section className="panel form-stack">
            <div className="forms-actions forms-between">
              <h2>Emails about this response</h2>
              <button
                type="button"
                className="inline-button"
                disabled={busy}
                onClick={reload}
              >
                Refresh
              </button>
            </div>
            <p className="field-help">
              The response is saved even when an email cannot be sent. Sent
              means your mail server accepted it.
            </p>
            {submission.delivery.length === 0 ? (
              <p>
                No email was set up for this form when the response arrived.
              </p>
            ) : (
              <ul className="forms-delivery-list">
                {submission.delivery.map((delivery) => (
                  <li key={delivery.id}>
                    <span className="field-help">
                      {delivery.kind === "thank_you"
                        ? "Thank-you to the visitor"
                        : "Alert to your team"}
                    </span>
                    <strong>{delivery.recipient}</strong>
                    <span>
                      {alertStatusNames[delivery.status]} · {delivery.attempts}{" "}
                      {delivery.attempts === 1 ? "try" : "tries"}
                    </span>
                    {delivery.lastErrorCode && (
                      <span className="field-help">
                        Reason code: {delivery.lastErrorCode}
                      </span>
                    )}
                    {delivery.sentAt && (
                      <span className="field-help">
                        Sent {new Date(delivery.sentAt).toLocaleString()}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage &&
              submission.delivery.some(
                (delivery) => delivery.status === "failed",
              ) && (
                <button
                  type="button"
                  className="button button-outline"
                  disabled={busy}
                  onClick={retry}
                >
                  Send failed emails again
                </button>
              )}
          </section>
        </div>
      </div>
    </>
  );
}

function LoadedDetail({
  formId,
  submissionId,
  reload,
}: {
  formId: string;
  submissionId: string;
  reload: () => void;
}) {
  const { data, error } = useResource<SubmissionDto>(
    `/api/admin/forms/submissions/${submissionId}`,
  );
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  if (data.formId !== formId)
    return <Notice>This response does not belong to the selected form.</Notice>;
  return <Detail initial={data} formId={formId} reload={reload} />;
}

export function SubmissionDetail({
  formId,
  submissionId,
}: {
  formId: string;
  submissionId: string;
}) {
  const [revision, setRevision] = useState(0);
  return (
    <LoadedDetail
      key={revision}
      formId={formId}
      submissionId={submissionId}
      reload={() => setRevision((value) => value + 1)}
    />
  );
}
