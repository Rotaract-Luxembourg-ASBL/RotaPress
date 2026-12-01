import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { and, asc, eq, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { alias, sqlNow, sqlNowPlusSeconds } from "@engine";
import { formWebhook, formWebhookDelivery } from "@schema/form-webhooks";
import { form, formSubmission } from "@schema/forms";
import type { Database } from "../../infrastructure/database/client";
import type { WebhookSender } from "../../infrastructure/http/WebhookClient";
import type { CredentialCipher } from "../../infrastructure/security/CredentialCipher";
import {
  eventDeliveryAllowed,
  featureDeliveryAllowed,
} from "./form_delivery_policy";
import { pausedWebhooks } from "./webhook_pause";

/**
 * One webhook takes at most this many of a run's turns. Without it, the oldest
 * notices of one address that has stopped answering would fill every run and
 * hold back the notices of the others.
 */
const turnsPerWebhook = 2;

// Eligibility refers to the delivery row by the `delivery` alias in every query.
const delivery = alias(formWebhookDelivery, "delivery");
const eligible = sql`exists (
  select 1 from ${formWebhook} hook join ${form} configured
    on configured.id = delivery.form_id and configured.organization_id = delivery.organization_id
  where hook.id = delivery.webhook_id and hook.organization_id = delivery.organization_id
    and (hook.form_id is null or hook.form_id = delivery.form_id)
    and hook.enabled and hook.revision = delivery.revision
    and ${eventDeliveryAllowed(sql`delivery.reviewed_at`)} and ${featureDeliveryAllowed(sql`delivery.reviewed_at`)}
)`;

export class FormWebhookRunner {
  constructor(
    private readonly db: Database,
    private readonly cipher: CredentialCipher,
    private readonly sender: WebhookSender,
    private readonly appUrl: string,
  ) {}

  async runBatch(limit = 5) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new Error("INVALID_JOB_BATCH_SIZE");
    const result = {
      processed: 0,
      sent: 0,
      deferred: 0,
      deliveryEnabled: this.sender.enabled,
    };
    await this.db
      .execute(sql`update ${formWebhookDelivery} delivery set status = 'cancelled',
      lease_token = null, lease_expires_at = null, last_error_code = 'DELIVERY_NO_LONGER_AUTHORIZED'
      where status in ('pending', 'processing') and not (${eligible})`);
    await this.db
      .execute(sql`update ${formWebhookDelivery} set status = 'failed',
      lease_token = null, lease_expires_at = null, last_error_code = 'DELIVERY_ATTEMPTS_EXHAUSTED'
      where attempts >= 5 and (status = 'pending' or (status = 'processing' and lease_expires_at <= ${sqlNow()}))`);
    if (!this.sender.enabled) return result;
    // Paused webhooks keep their notices waiting until someone checks them.
    const paused = await pausedWebhooks(this.db);
    const turns = new Map<string, number>();
    for (let index = 0; index < limit; index++) {
      const skipped = [
        ...paused,
        ...[...turns]
          .filter(([, taken]) => taken >= turnsPerWebhook)
          .map(([id]) => id),
      ];
      const token = randomUUID();
      // One locked candidate per transaction; concurrent workers skip it.
      const job = await this.db.transaction(async (tx) => {
        const [candidate] = await tx
          .select({
            id: delivery.id,
            formId: delivery.formId,
            submissionId: delivery.submissionId,
            organizationId: delivery.organizationId,
            webhookId: delivery.webhookId,
            sequence: delivery.sequence,
            responseStatus: delivery.responseStatus,
            queuedAt: delivery.createdAt,
          })
          .from(delivery)
          .where(
            and(
              lt(delivery.attempts, 5),
              or(
                and(
                  eq(delivery.status, "pending"),
                  lte(delivery.availableAt, sqlNow()),
                ),
                and(
                  eq(delivery.status, "processing"),
                  lte(delivery.leaseExpiresAt, sqlNow()),
                ),
              ),
              eligible,
              skipped.length
                ? notInArray(delivery.webhookId, skipped)
                : undefined,
            ),
          )
          .orderBy(asc(delivery.createdAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!candidate) return null;
        await tx
          .update(formWebhookDelivery)
          .set({
            status: "processing",
            attempts: sql`${formWebhookDelivery.attempts} + 1`,
            leaseToken: token,
            leaseExpiresAt: sqlNowPlusSeconds(120),
          })
          .where(eq(formWebhookDelivery.id, candidate.id));
        return candidate;
      });
      if (!job) break;
      turns.set(job.webhookId, (turns.get(job.webhookId) ?? 0) + 1);
      result.processed++;
      const [target] = await this.db
        .select({
          endpoint: formWebhook.endpoint,
          secret: formWebhook.secret,
          kind: form.kind,
          eventId: form.eventId,
          versionId: formSubmission.versionId,
          createdAt: formSubmission.createdAt,
        })
        .from(delivery)
        .innerJoin(formWebhook, eq(formWebhook.id, delivery.webhookId))
        .innerJoin(form, eq(form.id, delivery.formId))
        .innerJoin(formSubmission, eq(formSubmission.id, delivery.submissionId))
        .where(
          and(
            eq(delivery.id, job.id),
            eq(delivery.leaseToken, token),
            eq(delivery.status, "processing"),
            eligible,
          ),
        );
      if (!target) {
        await this.finish(
          job.id,
          token,
          false,
          "DELIVERY_NO_LONGER_AUTHORIZED",
          true,
        );
        result.deferred++;
        continue;
      }
      let sent = false;
      try {
        // The first notice is the response arriving; later ones are status changes.
        const changed = job.sequence > 0;
        const subject =
          target.kind === "registration"
            ? "event.registration"
            : "form.response";
        const body = JSON.stringify({
          id: job.id,
          type: `${subject}.${changed ? "status_changed" : "created"}`,
          createdAt: new Date(
            changed ? job.queuedAt : target.createdAt,
          ).toISOString(),
          data: {
            formId: job.formId,
            submissionId: job.submissionId,
            versionId: target.versionId,
            eventId: target.eventId,
            // The response's version: a receiver drops a notice older than one it has.
            ...(changed
              ? { status: job.responseStatus, sequence: job.sequence }
              : {}),
            url: new URL(
              `/admin/forms/${job.formId}/submissions/${job.submissionId}`,
              this.appUrl,
            ).href,
          },
        });
        const timestamp = String(Math.floor(Date.now() / 1000));
        const secret = this.cipher.open(
          target.secret,
          `form-webhook:${job.organizationId}:${job.webhookId}`,
        );
        const signature = createHmac("sha256", secret)
          .update(`${timestamp}.${body}`)
          .digest("hex");
        await this.sender.send(target.endpoint, body, {
          "x-rotapress-id": job.id,
          "x-rotapress-timestamp": timestamp,
          "x-rotapress-signature": `v1=${signature}`,
        });
        sent = true;
      } catch {
        /* Store only stable codes; destination errors and credentials stay private. */
      }
      await this.finish(
        job.id,
        token,
        sent,
        sent ? null : "WEBHOOK_DELIVERY_FAILED",
      );
      if (sent) result.sent++;
      else result.deferred++;
    }
    return result;
  }

  private async finish(
    id: string,
    token: string,
    sent: boolean,
    code: string | null,
    cancelled = false,
  ) {
    const attempts = formWebhookDelivery.attempts;
    await this.db
      .update(formWebhookDelivery)
      .set({
        status: cancelled
          ? "cancelled"
          : sent
            ? "sent"
            : sql`case when ${attempts} >= 5 then 'failed' else 'pending' end`,
        sentAt: sent ? sqlNow() : null,
        lastErrorCode: code,
        availableAt: sqlNowPlusSeconds(
          sql`least(3600, power(2, ${attempts}) * 30)`,
        ),
        leaseToken: null,
        leaseExpiresAt: null,
      })
      .where(
        and(
          eq(formWebhookDelivery.id, id),
          eq(formWebhookDelivery.leaseToken, token),
          eq(formWebhookDelivery.status, "processing"),
        ),
      );
  }
}
