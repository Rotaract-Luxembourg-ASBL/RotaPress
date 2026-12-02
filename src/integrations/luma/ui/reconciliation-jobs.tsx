"use client";
import { useState } from "react";
import { request, errorMessage } from "@/ui/api";
import { ConfirmDialog } from "@/ui/dialog";
import type { ReconciliationJobDto } from "../job_schemas";

const labels = {
  pending: "Queued",
  processing: "In progress",
  succeeded: "Complete",
  cancelled: "Cancelled",
  failed: "Failed",
};

export function ReconciliationJobs({
  jobs,
  endpoint,
  refresh,
  sourceId,
}: {
  jobs: ReconciliationJobDto[];
  endpoint: string;
  refresh: () => void;
  sourceId: string;
}) {
  const [review, setReview] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  async function cancel(id: string) {
    setBusy(true);
    setProblem(undefined);
    try {
      await request(`${endpoint}/cancel`, {
        method: "POST",
        body: JSON.stringify({ id, sourceId, confirmed: true }),
      });
      setReview(undefined);
      refresh();
    } catch (cause) {
      setProblem(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (!jobs.length) return null;
  return (
    <div className="form-stack" aria-label="Queued reconciliations">
      <div>
        <h3>Reconciliation requests</h3>
        <p>
          You can leave this page while a request runs. Signing out or losing
          event access cancels work that has not completed.
        </p>
      </div>
      <ul className="content-rows">
        {jobs.map((job) => (
          <li className="content-row" key={job.id}>
            <div>
              <strong>{labels[job.status]}</strong>
              <p className="small muted">
                Requested {new Date(job.createdAt).toLocaleString()} ·{" "}
                {job.attempts} of 3 attempts
              </p>
              {job.status === "pending" && (
                <p className="small">
                  Available after {new Date(job.availableAt).toLocaleString()}.
                  Refresh to see progress.
                </p>
              )}
              {job.message && <p>{job.message}</p>}
            </div>
            {["pending", "processing"].includes(job.status) && (
              <button
                className="button button-outline"
                onClick={() => {
                  setReview(job.id);
                  setProblem(undefined);
                }}
              >
                Cancel request
              </button>
            )}
          </li>
        ))}
      </ul>
      {review && (
        <ConfirmDialog
          title="Cancel this request?"
          line="It will not run or retry. Guests already imported are kept."
          confirmLabel="Cancel request"
          cancelLabel="Keep it"
          busyLabel="Cancelling…"
          busy={busy}
          problem={problem}
          onCancel={() => setReview(undefined)}
          onConfirm={() => void cancel(review)}
        />
      )}
    </div>
  );
}
