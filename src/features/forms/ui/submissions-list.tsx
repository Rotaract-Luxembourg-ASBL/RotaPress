"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { FormDto, SubmissionList } from "../form_types";
import { submissionStatuses, type SubmissionFilter } from "../form_schemas";
import { useCurrentUser } from "@/ui/admin-shell";
import { useResource } from "@/ui/api";
import { Loading, Notice, PageHeading } from "@/ui/primitives";
import { useCollectionLocation } from "@/ui/collection-location";
import { CollectionPagination } from "@/ui/collection-pagination";
import { StatusBadge } from "@/ui/collection";
import { ExportResponsesButton } from "./export-responses";
import {
  alertSummary,
  responseStatusNames,
  responseStatusTone,
} from "./response-status";

function SubmissionResults({
  formId,
  query,
  onPage,
}: {
  formId: string;
  query: string;
  onPage: (page: number) => void;
}) {
  const { data, error } = useResource<SubmissionList>(
    `/api/admin/forms/${formId}/submissions${query}`,
  );
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  return (
    <>
      <ul className="forms-submission-list">
        {data.submissions.map((submission) => (
          <li key={submission.id}>
            <Link
              href={`/admin/forms/${formId}/submissions/${submission.id}?returnTo=${encodeURIComponent(`/admin/forms/${formId}/submissions${query}`)}`}
            >
              <strong>
                Received {new Date(submission.receivedAt).toLocaleString()}
              </strong>
              <span className="muted">
                {alertSummary(submission.notifications)}
              </span>
            </Link>
            <StatusBadge tone={responseStatusTone(submission.status)}>
              {responseStatusNames[submission.status]}
            </StatusBadge>
          </li>
        ))}
        {data.submissions.length === 0 && (
          <li>No responses match these filters.</li>
        )}
      </ul>
      <CollectionPagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        noun="responses"
        onPage={onPage}
      />
    </>
  );
}

export function SubmissionsList({ formId }: { formId: string }) {
  const user = useCurrentUser();
  const location = useCollectionLocation();
  const { data: form, error: formError } = useResource<FormDto>(
    `/api/admin/forms/${formId}`,
  );
  const [status, setStatus] = useState<SubmissionFilter["status"] | "">(
    submissionStatuses.find(
      (value) => value === location.params.get("status"),
    ) ?? "",
  );
  const [after, setAfter] = useState(
    (location.params.get("after") ?? "").slice(0, 10),
  );
  const [before, setBefore] = useState(
    (location.params.get("before") ?? "").slice(0, 10),
  );
  const queryParams = new URLSearchParams();
  for (const key of ["status", "after", "before"]) {
    const value = location.params.get(key);
    if (value) queryParams.set(key, value);
  }
  queryParams.set("page", String(location.page));
  const query = `?${queryParams}`;
  const [error, setError] = useState<string>();

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    if (after && before && after > before) {
      setError("The start date must come before the end date.");
      return;
    }
    location.change({
      status,
      after: after ? new Date(`${after}T00:00:00`).toISOString() : "",
      before: before ? new Date(`${before}T23:59:59.999`).toISOString() : "",
    });
  }

  if (
    form &&
    !(form.event
      ? form.event.canReadSubmissions
      : user.capabilities.includes("submissions.read"))
  )
    return <Notice>You do not have permission to read responses.</Notice>;
  return (
    <>
      <PageHeading
        eyebrow="Responses"
        title={form?.draft.title ?? "Responses"}
        description="Only people allowed to review responses can see these answers."
      >
        <Link
          href={`/admin/inbox?formId=${formId}`}
          className="button button-outline"
        >
          Read in Response center
        </Link>
        <Link href={`/admin/forms/${formId}`} className="button button-outline">
          Back to form
        </Link>
      </PageHeading>
      {formError && <Notice>{formError}</Notice>}
      {error && <Notice>{error}</Notice>}
      <section className="panel">
        <form className="forms-filters" onSubmit={filter}>
          <label>
            Status
            <select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as typeof status)
              }
            >
              <option value="">All statuses</option>
              {submissionStatuses.map((value) => (
                <option value={value} key={value}>
                  {responseStatusNames[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            From date
            <input
              type="date"
              value={after}
              onChange={(event) => setAfter(event.target.value)}
            />
          </label>
          <label>
            Through date
            <input
              type="date"
              value={before}
              onChange={(event) => setBefore(event.target.value)}
            />
          </label>
          <button className="button button-outline">Apply filters</button>
          {(form?.event
            ? form.event.canReadSubmissions
            : user.capabilities.includes("submissions.export")) && (
            <ExportResponsesButton
              formId={formId}
              // History updates at once; React may still show the previous
              // list when someone downloads straight after applying filters.
              filters={() => {
                const current = new URLSearchParams(window.location.search);
                return {
                  status: current.get("status") ?? undefined,
                  after: current.get("after") ?? undefined,
                  before: current.get("before") ?? undefined,
                };
              }}
              onError={setError}
            />
          )}
        </form>
        <SubmissionResults
          key={query}
          formId={formId}
          query={query}
          onPage={(page) => location.change({ page }, false)}
        />
      </section>
    </>
  );
}
