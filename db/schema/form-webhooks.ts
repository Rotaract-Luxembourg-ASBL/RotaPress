import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { club, organization } from "./club";
import { form, formSubmission } from "./forms";

export const formWebhook = club.table(
  "form_webhook",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    // One form's webhook, or with no form the club's webhook for every form.
    formId: uuid("form_id"),
    endpoint: text("endpoint").notNull(),
    secret: text("secret").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    // Also notify when a response's review status changes.
    statusEvents: boolean("status_events").notNull().default(false),
    revision: integer("revision").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("form_webhook_form").on(table.formId),
    unique("form_webhook_org").on(table.id, table.organizationId),
    uniqueIndex("form_webhook_club")
      .on(table.organizationId)
      .where(sql`${table.formId} is null`),
    foreignKey({
      columns: [table.formId, table.organizationId],
      foreignColumns: [form.id, form.organizationId],
    }).onDelete("cascade"),
    check("form_webhook_revision", sql`${table.revision} > 0`),
  ],
);

export const formWebhookDelivery = club.table(
  "form_webhook_delivery",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    submissionId: uuid("submission_id").notNull(),
    webhookId: uuid("webhook_id").notNull(),
    // 0 is the response arriving; a status change uses the response's version.
    sequence: integer("sequence").notNull().default(0),
    responseStatus: text("response_status", {
      enum: ["new", "reviewing", "closed"],
    }),
    revision: integer("revision").notNull(),
    status: text("status", {
      enum: ["pending", "processing", "sent", "failed", "cancelled"],
    })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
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
      sql`${table.status} in ('pending', 'processing', 'sent', 'failed', 'cancelled')`,
    ),
    check(
      "form_webhook_delivery_attempts",
      sql`${table.attempts} >= 0 and ${table.revision} > 0`,
    ),
    check(
      "form_webhook_delivery_event",
      sql`${table.sequence} >= 0 and (${table.sequence} = 0) = (${table.responseStatus} is null) and (${table.responseStatus} is null or ${table.responseStatus} in ('new', 'reviewing', 'closed'))`,
    ),
    check(
      "form_webhook_delivery_lease",
      sql`(${table.status} = 'processing') = (${table.leaseToken} is not null and ${table.leaseExpiresAt} is not null)`,
    ),
  ],
);
