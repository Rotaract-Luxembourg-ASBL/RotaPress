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
import { user } from "./auth";
import { clubEvent } from "./events";
import { form, formSubmission } from "./forms";
import {
  freeText,
  identifier,
  instant,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/registrations.ts.
export const registrationSettings = mysqlTable(
  "registration_settings",
  {
    eventId: uuid("event_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    authority: varchar("authority", {
      length: 32,
      enum: ["none", "native", "luma"],
    })
      .notNull()
      .default("none"),
    formId: uuid("form_id"),
    capacity: int("capacity"),
    open: boolean("open").notNull().default(false),
    version: int("version").notNull().default(1),
    externalLocked: boolean("external_locked").notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: "registration_settings_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "registration_settings_form_scope",
      columns: [t.formId, t.eventId, t.organizationId],
      foreignColumns: [form.id, form.eventId, form.organizationId],
    }),
    check(
      "registration_authority",
      sql`${t.authority} = 'none' and ${t.formId} is null and ${t.open} = 0 or ${t.authority} = 'native' and ${t.formId} is not null or ${t.authority} = 'luma' and ${t.formId} is null and ${t.capacity} is null`,
    ),
    check(
      "registration_external_lock",
      sql`${t.externalLocked} = 0 or ${t.authority} = 'luma'`,
    ),
    check(
      "registration_capacity",
      sql`${t.capacity} is null or ${t.capacity} > 0`,
    ),
    check("registration_version", sql`${t.version} > 0`),
  ],
);

export const eventRegistration = mysqlTable(
  "event_registration",
  {
    id: uuidKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    formId: uuid("form_id").notNull(),
    submissionId: uuid("submission_id").notNull().unique(),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id),
    eventTitle: freeText("event_title").notNull(),
    status: varchar("status", {
      length: 32,
      enum: ["confirmed", "cancelled"],
    })
      .notNull()
      .default("confirmed"),
    createdAt: recordedAt("created_at"),
    cancelledAt: instant("cancelled_at"),
    activeEventId: uuid("active_event_id").generatedAlwaysAs(
      sql`case when \`status\` = 'confirmed' then \`event_id\` end`,
      { mode: "stored" },
    ),
  },
  (t) => [
    unique("registration_guest_scope").on(
      t.id,
      t.eventId,
      t.organizationId,
      t.userId,
    ),
    foreignKey({
      name: "event_registration_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "event_registration_form_scope",
      columns: [t.formId, t.eventId, t.organizationId],
      foreignColumns: [form.id, form.eventId, form.organizationId],
    }),
    foreignKey({
      name: "event_registration_submission_scope",
      columns: [t.submissionId, t.formId, t.organizationId],
      foreignColumns: [
        formSubmission.id,
        formSubmission.formId,
        formSubmission.organizationId,
      ],
    }),
    uniqueIndex("registration_active_person").on(t.activeEventId, t.userId),
    index("registration_user").on(t.userId, t.createdAt),
    check(
      "registration_status",
      sql`${t.status} = 'confirmed' and ${t.cancelledAt} is null or ${t.status} = 'cancelled' and ${t.cancelledAt} is not null`,
    ),
  ],
);

// Mirrors db/schema/registrations.ts eventCheckIn.
export const eventCheckIn = mysqlTable(
  "event_check_in",
  {
    registrationId: uuid("registration_id").primaryKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    registrationUserId: identifier("registration_user_id").notNull(),
    code: varchar("code", { length: 22 }).notNull(),
    arrivedAt: instant("arrived_at"),
    arrivedBy: identifier("arrived_by").references(() => user.id),
    updatedAt: recordedAt("updated_at"),
  },
  (t) => [
    foreignKey({
      name: "event_check_in_registration_scope",
      columns: [
        t.registrationId,
        t.eventId,
        t.organizationId,
        t.registrationUserId,
      ],
      foreignColumns: [
        eventRegistration.id,
        eventRegistration.eventId,
        eventRegistration.organizationId,
        eventRegistration.userId,
      ],
    }),
    uniqueIndex("event_check_in_code").on(t.code),
    index("event_check_in_event").on(t.eventId, t.arrivedAt),
    index("event_check_in_arrived_by").on(t.arrivedBy),
    check(
      "event_check_in_arrival",
      sql`${t.arrivedAt} is null = (${t.arrivedBy} is null)`,
    ),
    check("event_check_in_code_length", sql`char_length(${t.code}) = 22`),
  ],
);
