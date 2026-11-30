import "server-only";
import type { services as applicationServices } from "./services";

type Services = typeof applicationServices;
/** One job summary: counts only, never addresses, answers or provider data. */
export type JobReport = { event: string } & Record<string, unknown>;

/**
 * Runs each bounded scheduled job once, in a fixed order, with the restricted
 * runtime account. Every runner caps its own batch, so one call has bounded work.
 * Used by `jobs:run` (Docker supervisor and local) and the cron endpoint
 * (`/api/jobs`) of shared Node hosting. Summaries are reported as each job ends.
 */
export async function runScheduledJobs(
  services: Services,
  report: (summary: JobReport) => void,
): Promise<void> {
  const exports = await services.automationRuntime.expireExports();
  report({ event: "automation_exports_expired", processed: exports.expired, ...exports });
  const mediaUploads = await services.mediaUploads.expire();
  report({ event: "media_uploads_expired", processed: mediaUploads.expired, ...mediaUploads });
  const notifications = await services.notifications.runBatch();
  const calendarSync = await services.calendarSources.runBatch();
  report({ event: "calendar_feeds_refreshed", processed: calendarSync.checked, ...calendarSync });
  const calendar = await services.calendarNotifications.runBatch();
  report({ event: "calendar_notifications_processed", processed: calendar.checked, ...calendar });
  report({ event: "form_notifications_processed", ...notifications });
  const publications = await services.publications.runBatch();
  const webhooks = await services.webhookNotifications.runBatch();
  report({ event: "form_webhooks_processed", ...webhooks });
  report({ event: "cms_publications_processed", ...publications });
  const reconciliations = await services.lumaReconciliation.runBatch();
  report({ event: "luma_reconciliations_processed", ...reconciliations });
}
