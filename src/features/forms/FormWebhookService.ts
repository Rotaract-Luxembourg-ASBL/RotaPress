import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { sqlClock, updateReturning } from "@engine";
import { z } from "zod";
import { formWebhook, formWebhookDelivery } from "@schema/form-webhooks";
import { AuditRepository } from "../../core/audit/AuditRepository";
import {
  AuthorizationService,
  DomainError,
  type DatabaseExecutor,
  type TrustedActor,
} from "../../core/authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import type { CredentialCipher } from "../../infrastructure/security/CredentialCipher";
import { FormRepository } from "./FormRepository";
import { FormScopePolicy } from "./FormScopePolicy";
import { pausedWebhooks } from "./webhook_pause";
import { webhookSaveSchema, type WebhookSettings } from "./webhook_schemas";

/** One form's webhook, or with `null` the club's webhook for every form. */
type Target = string | null;

export class FormWebhookService {
  private readonly scope: FormScopePolicy;
  private readonly forms: FormRepository;
  private readonly audit = new AuditRepository();
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly cipher: CredentialCipher,
    private readonly deliveryEnabled: boolean,
  ) {
    this.scope = new FormScopePolicy(db, authorization);
    this.forms = new FormRepository(db);
  }

  /**
   * The club the caller may configure this webhook for. A webhook sends
   * notices to another app, so every webhook takes the connected-apps
   * permission: an event manager who may change an event form's settings may
   * not see or change where its notices go. A form's webhook also takes that
   * form's settings scope; the club's webhook hears about every form, event
   * forms included, so it takes the club-wide form settings permission.
   */
  private async permitted(
    actor: TrustedActor,
    formId: Target,
    executor: DatabaseExecutor = this.db,
  ): Promise<string> {
    await this.authorization.require(actor, "integrations.manage", executor);
    if (formId) {
      z.uuid().parse(formId);
      return (await this.scope.require(actor, formId, "settings", executor))
        .organizationId;
    }
    return (await this.authorization.require(actor, "forms.settings", executor))
      .organizationId;
  }

  private target(formId: Target, organizationId: string) {
    return and(
      eq(formWebhook.organizationId, organizationId),
      formId ? eq(formWebhook.formId, formId) : isNull(formWebhook.formId),
    );
  }

  async settings(
    actor: TrustedActor,
    formId: Target,
  ): Promise<WebhookSettings> {
    const organizationId = await this.permitted(actor, formId);
    const [current] = await this.db
      .select()
      .from(formWebhook)
      .where(this.target(formId, organizationId));
    const deliveries = current
      ? await this.db
          .select({
            id: formWebhookDelivery.id,
            formId: formWebhookDelivery.formId,
            submissionId: formWebhookDelivery.submissionId,
            sequence: formWebhookDelivery.sequence,
            responseStatus: formWebhookDelivery.responseStatus,
            status: formWebhookDelivery.status,
            attempts: formWebhookDelivery.attempts,
            errorCode: formWebhookDelivery.lastErrorCode,
            createdAt: formWebhookDelivery.createdAt,
          })
          .from(formWebhookDelivery)
          .where(
            and(
              eq(formWebhookDelivery.webhookId, current.id),
              eq(formWebhookDelivery.organizationId, organizationId),
            ),
          )
          .orderBy(desc(formWebhookDelivery.createdAt))
          .limit(20)
      : [];
    return {
      configured: Boolean(current),
      endpoint: current?.endpoint ?? "",
      enabled: current?.enabled ?? false,
      statusEvents: current?.statusEvents ?? false,
      revision: current?.revision ?? 0,
      secretConfigured: Boolean(current?.secret),
      deliveryEnabled: this.deliveryEnabled,
      paused: current
        ? (await pausedWebhooks(this.db, current.id)).has(current.id)
        : false,
      deliveries: deliveries.map(({ sequence, ...job }) => ({
        ...job,
        event:
          sequence === 0 ? ("received" as const) : ("status_changed" as const),
        createdAt: job.createdAt.toISOString(),
      })),
    };
  }

  async save(actor: TrustedActor, formId: Target, input: unknown) {
    const values = webhookSaveSchema.parse(input);
    await this.db.transaction(async (tx) => {
      let organizationId: string;
      if (formId) {
        z.uuid().parse(formId);
        await this.authorization.require(actor, "integrations.manage", tx);
        const locked = await this.scope.lock(actor, formId, "settings", tx);
        // A form's own webhook also sends its answers to another app.
        this.authorization.requireRecent(actor);
        if (locked.current.archived)
          throw new DomainError(
            "FORM_ARCHIVED",
            "Restore this form before changing delivery.",
            409,
          );
        organizationId = locked.organizationId;
      } else {
        // Where every form's notices go is a sensitive change, like an API
        // connection: it needs a recent sign-in. One club row serializes saves.
        this.authorization.requireRecent(actor);
        organizationId = await this.permitted(actor, null, tx);
        await this.forms.lockInstalled(tx);
      }
      const [current] = await tx
        .select()
        .from(formWebhook)
        .where(this.target(formId, organizationId));
      if ((current?.revision ?? 0) !== values.expectedRevision)
        throw new DomainError(
          "WEBHOOK_CHANGED",
          "Reload the current webhook settings before saving.",
          409,
        );
      const id = current?.id ?? randomUUID();
      if (!current && !values.secret)
        throw new DomainError(
          "WEBHOOK_SECRET_REQUIRED",
          "Enter a signing secret of at least 32 characters.",
          422,
        );
      const secret = values.secret
        ? this.cipher.seal(
            values.secret,
            `form-webhook:${organizationId}:${id}`,
          )
        : current!.secret;
      const next = {
        endpoint: values.endpoint,
        enabled: values.enabled,
        statusEvents: values.statusEvents ?? current?.statusEvents ?? false,
        secret,
        revision: values.expectedRevision + 1,
        updatedAt: new Date(),
      };
      if (current)
        await tx.update(formWebhook).set(next).where(eq(formWebhook.id, id));
      else
        await tx
          .insert(formWebhook)
          .values({ ...next, id, formId, organizationId });
      // A reviewed destination change or pause never sends an old response to a new target.
      await tx
        .update(formWebhookDelivery)
        .set({
          status: "cancelled",
          leaseToken: null,
          leaseExpiresAt: null,
          lastErrorCode: "CONFIGURATION_CHANGED",
        })
        .where(
          and(
            eq(formWebhookDelivery.webhookId, id),
            inArray(formWebhookDelivery.status, [
              "pending",
              "processing",
              "failed",
            ]),
          ),
        );
      await this.audit.record(tx, {
        organizationId,
        actorUserId: actor.userId,
        action: formId ? "form.webhook.configured" : "club.webhook.configured",
        targetId: formId ?? id,
      });
    });
    return this.settings(actor, formId);
  }

  async retry(actor: TrustedActor, formId: Target, input: unknown) {
    const { deliveryId } = z
      .object({ deliveryId: z.uuid() })
      .strict()
      .parse(input);
    await this.db.transaction(async (tx) => {
      let organizationId: string;
      if (formId) {
        z.uuid().parse(formId);
        await this.authorization.require(actor, "integrations.manage", tx);
        organizationId = (await this.scope.lock(actor, formId, "settings", tx))
          .organizationId;
      } else {
        organizationId = await this.permitted(actor, null, tx);
        await this.forms.lockInstalled(tx);
      }
      const [hook] = await tx
        .select()
        .from(formWebhook)
        .where(
          and(
            this.target(formId, organizationId),
            eq(formWebhook.enabled, true),
          ),
        );
      if (!hook)
        throw new DomainError(
          "WEBHOOK_PAUSED",
          "Enable the current webhook before retrying.",
          409,
        );
      const rows = await updateReturning(
        tx,
        formWebhookDelivery,
        {
          status: "pending",
          attempts: 0,
          reviewedAt: sqlClock(),
          availableAt: new Date(),
          leaseToken: null,
          leaseExpiresAt: null,
          lastErrorCode: null,
        },
        and(
          eq(formWebhookDelivery.id, deliveryId),
          eq(formWebhookDelivery.organizationId, organizationId),
          eq(formWebhookDelivery.webhookId, hook.id),
          eq(formWebhookDelivery.revision, hook.revision),
          eq(formWebhookDelivery.status, "failed"),
        ),
        { id: formWebhookDelivery.id },
      );
      if (!rows.length)
        throw new DomainError(
          "WEBHOOK_RETRY_UNAVAILABLE",
          "Only failed deliveries for this current destination can be retried.",
          409,
        );
      await this.audit.record(tx, {
        organizationId,
        actorUserId: actor.userId,
        action: formId ? "form.webhook.retried" : "club.webhook.retried",
        targetId: deliveryId,
      });
    });
    return this.settings(actor, formId);
  }
}
