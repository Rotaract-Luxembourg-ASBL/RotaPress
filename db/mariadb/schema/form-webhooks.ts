import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { form, formSubmission } from "./forms";
import { freeText, instant, recordedAt, uuid, uuidKey } from "./columns";

// Mirrors db/schema/form-webhooks.ts.
export const formWebhook = mysqlTable(
  "form_webhook",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    // One form's webhook, or with no form the club's webhook for every form.
    formId: uuid("form_id"),
    endpoint: freeText("endpoint").notNull(),
    secret: freeText("secret").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    // Also notify when a response's review status changes.
    statusEvents: boolean("status_events").notNull().default(false),
    revision: int("revision").notNull().default(1),
    updatedAt: recordedAt("updated_at"),
    // PostgreSQL uses a partial unique index: one club-wide webhook per club.
    clubOrganizationId: uuid("club_organization_id").generatedAlwaysAs(
      sql`case when \`form_id\` is null then \`organization_id\` end`,
      { mode: "stored" },
    ),
  },
  (table) => [
    unique("form_webhook_form").on(table.formId),
    unique("form_webhook_org").on(table.id, table.organizationId),
    uniqueIndex("form_webhook_club").on(table.clubOrganizationId),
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
    // 0 is the response arriving; a status change uses the response's version.
    sequence: int("sequence").notNull().default(0),
    responseStatus: varchar("response_status", {
      length: 32,
      enum: ["new", "reviewing", "closed"],
    }),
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
    unique("form_webhook_submission_event").on(
      table.webhookId,
      table.submissionId,
      table.sequence,
    ),
    // The club's webhook serves every form, so the form is tied to the
    // response below and checked against the webhook when a notice is sent.
    foreignKey({
      name: "form_webhook_delivery_webhook_org",
      columns: [table.webhookId, table.organizationId],
      foreignColumns: [formWebhook.id, formWebhook.organizationId],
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
    // The settings panel lists one webhook's latest notices.
    index("form_webhook_recent").on(table.webhookId, table.createdAt),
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
      "form_webhook_delivery_event",
      sql`${table.sequence} >= 0 and ${table.sequence} = 0 = (${table.responseStatus} is null) and (${table.responseStatus} is null or ${table.responseStatus} in ('new','reviewing','closed'))`,
    ),
    check(
      "form_webhook_delivery_lease",
      sql`${table.status} = 'processing' = (${table.leaseToken} is not null and ${table.leaseExpiresAt} is not null)`,
    ),
  ],
);
