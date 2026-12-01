import type { SubmissionStatus } from "../form_schemas";
import type { SubmissionSummary } from "../form_types";

/** One set of words for a response's review status, wherever it is shown. */
export const responseStatusNames: Record<SubmissionStatus, string> = {
  new: "New",
  reviewing: "In progress",
  closed: "Closed",
};

export const responseStatusTone = (status: SubmissionStatus) =>
  status === "new" ? "warning" : status === "closed" ? "success" : "neutral";

/** How the email alert to the team went, in plain words. */
export const alertStatusNames = {
  pending: "Waiting to send",
  processing: "Waiting to send",
  sent: "Sent",
  failed: "Could not be sent",
} as const;

export function alertSummary(value: SubmissionSummary["notifications"]) {
  const waiting = value.pending + value.processing;
  const parts = [
    waiting > 0 ? `${waiting} waiting to send` : "",
    value.sent > 0 ? `${value.sent} sent` : "",
    value.failed > 0 ? `${value.failed} could not be sent` : "",
  ].filter(Boolean);
  return parts.length ? `Email alert: ${parts.join(", ")}` : "No email alert";
}
