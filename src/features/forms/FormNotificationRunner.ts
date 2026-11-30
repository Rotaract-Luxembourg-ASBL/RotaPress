import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, lt, lte, or, sql } from "drizzle-orm";
import { jsonArrayHasText, sqlNow, sqlNowPlusSeconds } from "@engine";
import {
  form,
  formNotification,
  formSubmission,
  formVersion,
} from "@schema/forms";
import type { Database } from "@/infrastructure/database/client";
import type { ApplicationMailer } from "@/infrastructure/email/ApplicationMailer";

import {
  eventDeliveryAllowed,
  featureDeliveryAllowed,
} from "./form_delivery_policy";
import { formDefinitionSchema } from "./form_schemas";

const notifications = formNotification;

/** Bounded durable outbox consumer. SMTP is outside the submission transaction. */
export class FormNotificationRunner {
  constructor(
    private readonly db: Database,
    private readonly mailer: Pick<
      ApplicationMailer,
      "sendSubmissionNotification"
    > &
      Partial<Pick<ApplicationMailer, "sendSubmissionThankYou">>,
    private readonly appUrl: string,
  ) {}

  async runBatch(limit = 5) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new Error("INVALID_JOB_BATCH_SIZE");
    const result = { processed: 0, sent: 0, deferred: 0 };
    const reviewed = sql`notification.reviewed_at`;
    await this.db.execute(sql`UPDATE ${notifications} AS notification SET
      status = 'failed', lease_token = NULL, lease_expires_at = NULL, last_error_code = 'FEATURE_DISABLED'
      WHERE status in ('pending', 'processing') AND EXISTS (
        SELECT 1 FROM ${form} AS configured WHERE configured.id = notification.form_id
          AND configured.organization_id = notification.organization_id
          AND NOT (${featureDeliveryAllowed(reviewed)} AND ${eventDeliveryAllowed(reviewed)})
      )`);
    // Recipients come from current trusted settings, never public input. Keeping
    // an accepted submission through archival also keeps its delivery eligible.
    await this.db.execute(sql`UPDATE ${notifications} AS notification SET
      status = 'failed', lease_token = NULL, lease_expires_at = NULL,
      last_error_code = 'RECIPIENT_REMOVED'
      WHERE (status = 'pending' OR (status = 'processing' AND lease_expires_at <= ${sqlNow()}))
      AND notification.kind = 'alert'
      AND NOT EXISTS (
        SELECT 1 FROM ${form} AS configured WHERE configured.id = notification.form_id
          AND configured.organization_id = notification.organization_id
          AND ${jsonArrayHasText(sql`configured.recipients`, sql`notification.recipient`)}
      )`);
    // Turning the thank-you email off also stops the ones still waiting.
    await this.db.execute(sql`UPDATE ${notifications} AS notification SET
      status = 'failed', lease_token = NULL, lease_expires_at = NULL,
      last_error_code = 'THANK_YOU_TURNED_OFF'
      WHERE (status = 'pending' OR (status = 'processing' AND lease_expires_at <= ${sqlNow()}))
      AND notification.kind = 'thank_you'
      AND NOT EXISTS (
        SELECT 1 FROM ${form} AS configured WHERE configured.id = notification.form_id
          AND configured.organization_id = notification.organization_id
          AND configured.thank_you
      )`);
    // A worker may have stopped after its final SMTP attempt. Expired leases are
    // visible failures, never permanent 'processing' records or silent success.
    await this.db.execute(sql`UPDATE ${notifications} SET status = 'failed',
      lease_token = NULL, lease_expires_at = NULL, last_error_code = 'DELIVERY_ATTEMPTS_EXHAUSTED'
      WHERE attempts >= 5 AND ((status = 'processing' AND lease_expires_at <= ${sqlNow()}) OR status = 'pending')`);
    // Eligibility reads the stored review instant, so no precision is lost in transit.
    const deliverable = sql`exists (
      select 1 from ${form} configured where configured.id = ${notifications.formId}
        and configured.organization_id = ${notifications.organizationId}
        and ((${notifications.kind} = 'alert'
            and ${jsonArrayHasText(sql`configured.recipients`, notifications.recipient)})
          or (${notifications.kind} = 'thank_you' and configured.thank_you))
        and ${eventDeliveryAllowed(sql`${notifications.reviewedAt}`)}
        and ${featureDeliveryAllowed(sql`${notifications.reviewedAt}`)}
    )`;
    for (let index = 0; index < limit; index++) {
      const leaseToken = randomUUID();
      // One locked candidate per transaction; concurrent workers skip it.
      const notification = await this.db.transaction(async (tx) => {
        const [candidate] = await tx
          .select({
            id: notifications.id,
            kind: notifications.kind,
            recipient: notifications.recipient,
            submissionId: notifications.submissionId,
            formId: notifications.formId,
          })
          .from(notifications)
          .where(
            and(
              lt(notifications.attempts, 5),
              or(
                and(
                  eq(notifications.status, "pending"),
                  lte(notifications.availableAt, sqlNow()),
                ),
                and(
                  eq(notifications.status, "processing"),
                  lte(notifications.leaseExpiresAt, sqlNow()),
                ),
              ),
              deliverable,
            ),
          )
          .orderBy(asc(notifications.availableAt), asc(notifications.createdAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!candidate) return null;
        await tx
          .update(notifications)
          .set({
            status: "processing",
            attempts: sql`${notifications.attempts} + 1`,
            leaseToken,
            leaseExpiresAt: sqlNowPlusSeconds(120),
          })
          .where(eq(notifications.id, candidate.id));
        return candidate;
      });
      if (!notification) break;
      result.processed++;
      const owned = and(
        eq(notifications.id, notification.id),
        eq(notifications.leaseToken, leaseToken),
      );
      const [current] = await this.db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.id, notification.id), deliverable));
      if (!current) {
        await this.db
          .update(notifications)
          .set({
            status: "pending",
            attempts: sql`greatest(0, ${notifications.attempts} - 1)`,
            availableAt: sqlNowPlusSeconds(60),
            leaseToken: null,
            leaseExpiresAt: null,
            lastErrorCode: "DELIVERY_PAUSED",
          })
          .where(and(owned, eq(notifications.status, "processing")));
        result.deferred++;
        continue;
      }
      const link = new URL(
        `/admin/forms/${notification.formId}/submissions/${notification.submissionId}`,
        this.appUrl,
      ).href;
      let delivered = false;
      try {
        // Stable Message-ID assists mail clients; SMTP acknowledgements cannot
        // guarantee exactly-once delivery after a process or network failure.
        if (notification.kind === "thank_you")
          await this.sendThankYou(notification);
        else
          await this.mailer.sendSubmissionNotification(
            notification.recipient,
            link,
            `<form-${notification.id}@rotapress.local>`,
            notification.formId,
          );
        delivered = true;
      } catch {
        // Never persist raw SMTP exceptions, credentials, addresses or answers.
      }
      if (delivered) {
        await this.db
          .update(notifications)
          .set({
            status: "sent",
            sentAt: sqlNow(),
            lastErrorCode: null,
            leaseToken: null,
            leaseExpiresAt: null,
          })
          .where(owned);
        result.sent++;
      } else {
        await this.db
          .update(notifications)
          .set({
            status: sql`case when ${notifications.attempts} >= 5 then 'failed' else 'pending' end`,
            availableAt: sqlNowPlusSeconds(
              sql`least(3600, power(2, ${notifications.attempts}) * 30)`,
            ),
            lastErrorCode: "MAIL_DELIVERY_UNAVAILABLE",
            leaseToken: null,
            leaseExpiresAt: null,
          })
          .where(owned);
        result.deferred++;
      }
    }
    return result;
  }

  /** Sends the confirmation message of the version the visitor filled in. */
  private async sendThankYou(notification: {
    id: string;
    recipient: string;
    submissionId: string;
  }) {
    const [version] = await this.db
      .select({ definition: formVersion.definition })
      .from(formSubmission)
      .innerJoin(
        formVersion,
        and(
          eq(formVersion.id, formSubmission.versionId),
          eq(formVersion.organizationId, formSubmission.organizationId),
        ),
      )
      .where(eq(formSubmission.id, notification.submissionId));
    const definition = formDefinitionSchema.parse(version?.definition);
    if (!this.mailer.sendSubmissionThankYou)
      throw new Error("THANK_YOU_SENDER_UNAVAILABLE");
    await this.mailer.sendSubmissionThankYou(
      notification.recipient,
      { formTitle: definition.title, message: definition.successMessage },
      `<form-${notification.id}@rotapress.local>`,
    );
  }
}
