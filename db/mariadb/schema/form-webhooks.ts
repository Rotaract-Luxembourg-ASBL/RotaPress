import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { form, formSubmission } from "./forms";
import { freeText, instant, recordedAt, uuid, uuidKey } from "./columns";

// Mirrors db/schema/form-webhooks.ts.
export const formWebhook = mysqlTable(
  "form_webhook",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    endpoint: freeText("endpoint").notNull(),
    secret: freeText("secret").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    revision: int("revision").notNull().default(1),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    unique("form_webhook_form").on(table.formId),
    unique("form_webhook_scope").on(
      table.id,
      table.formId,
      table.organizationId,
    ),
    foreignKey({
      name: "form_webhook_form_scope",
      columns: [table.formId, table.organizationId],
      foreignColumns: [form.id, form.organizationId],
    }).onDelete("cascade"),
    check("form_webhook_revision", sql`${table.revision} > 0`),
  ],
);

export const formWebhookDelivery = mysqlTable(
  "form_webhook_delivery",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    submissionId: uuid("submission_id").notNull(),
    webhookId: uuid("webhook_id").notNull(),
    revision: int("revision").notNull(),
    status: varchar("status", {
      length: 32,
      enum: ["pending", "processing", "sent", "failed", "cancelled"],
    })
      .notNull()
      .default("pending"),
    attempts: int("attempts").notNull().default(0),
    reviewedAt: recordedAt("reviewed_at"),
    availableAt: recordedAt("available_at"),
    createdAt: recordedAt("created_at"),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: instant("lease_expires_at"),
    lastErrorCode: freeText("last_error_code"),
    sentAt: instant("sent_at"),
  },
  (table) => [
    unique("form_webhook_submission").on(table.webhookId, table.submissionId),
    foreignKey({
      name: "form_webhook_delivery_webhook_scope",
      columns: [table.webhookId, table.formId, table.organizationId],
      foreignColumns: [
        formWebhook.id,
        formWebhook.formId,
        formWebhook.organizationId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "form_webhook_delivery_submission_scope",
      columns: [table.submissionId, table.formId, table.organizationId],
      foreignColumns: [
        formSubmission.id,
        formSubmission.formId,
        formSubmission.organizationId,
      ],
    }).onDelete("cascade"),
    index("form_webhook_queue").on(table.status, table.availableAt),
    index("form_webhook_history").on(table.formId, table.createdAt),
    index("form_webhook_response").on(table.submissionId),
    check(
      "form_webhook_delivery_status",
      sql`${table.status} in ('pending','processing','sent','failed','cancelled')`,
    ),
    check(
      "form_webhook_delivery_attempts",
      sql`${table.attempts} >= 0 and ${table.revision} > 0`,
    ),
    check(
      "form_webhook_delivery_lease",
      sql`${table.status} = 'processing' = (${table.leaseToken} is not null and ${table.leaseExpiresAt} is not null)`,
    ),
  ],
);
