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
  type MySqlTableExtraConfigValue,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import { clubEvent } from "./events";
import {
  emptyJsonArray,
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/forms.ts plus the published pointer PostgreSQL adds in reviewed SQL.
export const form = mysqlTable(
  "form",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    eventId: uuid("event_id"),
    kind: varchar("kind", {
      length: 32,
      enum: ["contact", "membership", "event", "registration"],
    }).notNull(),
    archived: boolean("archived").notNull().default(false),
    draftRevision: int("draft_revision").notNull().default(1),
    draft: json("draft").notNull(),
    publishedVersionId: uuid("published_version_id"),
    recipients: json("recipients").notNull().default(emptyJsonArray),
    retentionDays: int("retention_days"),
    // Emails the confirmation message to the address the visitor entered.
    thankYou: boolean("thank_you").notNull().default(false),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  // Annotated: the published pointer makes form and form_version mutually referential.
  (table): MySqlTableExtraConfigValue[] => [
    unique("form_id_org").on(table.id, table.organizationId),
    unique("form_event_scope").on(
      table.id,
      table.eventId,
      table.organizationId,
    ),
    index("form_event").on(table.organizationId, table.eventId),
    foreignKey({
      name: "form_event_id_organization_id_event_id_organization_id_fk",
      columns: [table.eventId, table.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "form_published_version_scope",
      columns: [table.publishedVersionId, table.id, table.organizationId],
      foreignColumns: [
        formVersion.id,
        formVersion.formId,
        formVersion.organizationId,
      ],
    }),
    check(
      "form_kind",
      sql`${table.kind} in ('contact','membership','event','registration')`,
    ),
    check(
      "form_event_kind",
      sql`${table.eventId} is null and ${table.kind} in ('contact','membership') or ${table.eventId} is not null and ${table.kind} in ('event','registration')`,
    ),
    check("form_draft_revision", sql`${table.draftRevision} > 0`),
    check(
      "form_retention_days",
      sql`${table.retentionDays} is null or ${table.retentionDays} between 1 and 36500`,
    ),
  ],
);

export const formVersion = mysqlTable(
  "form_version",
  {
    id: uuidKey(),
    formId: uuid("form_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    number: int("number").notNull(),
    definition: json("definition").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    unique("form_version_id_form_org").on(
      table.id,
      table.formId,
      table.organizationId,
    ),
    unique("form_version_form_number").on(table.formId, table.number),
    foreignKey({
      name: "form_version_form_scope",
      columns: [table.formId, table.organizationId],
      foreignColumns: [form.id, form.organizationId],
    }).onDelete("cascade"),
    check("form_version_number", sql`${table.number} > 0`),
  ],
);

export const formSubmission = mysqlTable(
  "form_submission",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    versionId: uuid("version_id").notNull(),
    requestId: uuid("request_id").notNull(),
    payloadHash: freeText("payload_hash").notNull(),
    answers: json("answers").notNull(),
    version: int("version").notNull().default(1),
    submittedByUserId: identifier("submitted_by_user_id").references(
      () => user.id,
    ),
    membershipStatus: varchar("membership_status", {
      length: 32,
      enum: ["pending", "approved"],
    }),
    status: varchar("status", {
      length: 32,
      enum: ["new", "reviewing", "closed"],
    })
      .notNull()
      .default("new"),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    unique("form_submission_id_form_org").on(
      table.id,
      table.formId,
      table.organizationId,
    ),
    unique("form_submission_request").on(table.formId, table.requestId),
    foreignKey({
      name: "form_submission_version_scope",
      columns: [table.versionId, table.formId, table.organizationId],
      foreignColumns: [
        formVersion.id,
        formVersion.formId,
        formVersion.organizationId,
      ],
    }),
    index("form_submission_form_created").on(table.formId, table.createdAt),
    check("form_submission_version_positive", sql`${table.version} > 0`),
    check(
      "form_submission_status",
      sql`${table.status} in ('new','reviewing','closed')`,
    ),
    check(
      "form_submission_membership",
      sql`${table.membershipStatus} is null or ${table.membershipStatus} in ('pending','approved') and ${table.submittedByUserId} is not null`,
    ),
  ],
);

export const formNotification = mysqlTable(
  "form_notification",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    submissionId: uuid("submission_id").notNull(),
    recipient: varchar("recipient", { length: 320 }).notNull(),
    // 'alert' goes to the team's saved recipients; 'thank_you' to the visitor.
    kind: varchar("kind", { length: 32, enum: ["alert", "thank_you"] })
      .notNull()
      .default("alert"),
    status: varchar("status", {
      length: 32,
      enum: ["pending", "processing", "sent", "failed"],
    })
      .notNull()
      .default("pending"),
    attempts: int("attempts").notNull().default(0),
    availableAt: recordedAt("available_at"),
    reviewedAt: recordedAt("reviewed_at"),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: instant("lease_expires_at"),
    lastErrorCode: freeText("last_error_code"),
    sentAt: instant("sent_at"),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    unique("form_notification_submission_recipient_kind").on(
      table.submissionId,
      table.recipient,
      table.kind,
    ),
    foreignKey({
      name: "form_notification_submission_scope",
      columns: [table.submissionId, table.formId, table.organizationId],
      foreignColumns: [
        formSubmission.id,
        formSubmission.formId,
        formSubmission.organizationId,
      ],
    }).onDelete("cascade"),
    index("form_notification_pending").on(table.status, table.availableAt),
    check(
      "form_notification_status",
      sql`${table.status} in ('pending','processing','sent','failed')`,
    ),
    check(
      "form_notification_kind",
      sql`${table.kind} in ('alert','thank_you')`,
    ),
    check("form_notification_attempts", sql`${table.attempts} >= 0`),
    check(
      "form_notification_lease",
      sql`${table.status} = 'processing' = (${table.leaseToken} is not null and ${table.leaseExpiresAt} is not null)`,
    ),
  ],
);
