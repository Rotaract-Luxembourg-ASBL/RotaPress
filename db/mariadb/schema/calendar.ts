import { randomUUID } from "node:crypto";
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
import { user } from "./auth";
import { organization } from "./club";
import {
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";
import type {
  CalendarDefinition,
  CalendarPageDefinition,
  ScheduleDefinition,
} from "../../../src/features/calendar/calendar_schemas";

// Mirrors db/schema/calendar.ts.
export const calendar = mysqlTable(
  "calendar",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    draft: json("draft").$type<CalendarDefinition>().notNull(),
    published: json("published").$type<CalendarDefinition>(),
    version: int("version").notNull().default(1),
    archived: boolean("archived").notNull().default(false),
    updatedAt: recordedAt("updated_at"),
  },
  (t) => [
    unique("calendar_scope").on(t.id, t.organizationId),
    index("calendar_org").on(t.organizationId),
    check("calendar_version", sql`${t.version} > 0`),
  ],
);

export const calendarSchedule = mysqlTable(
  "calendar_schedule",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    calendarId: uuid("calendar_id").notNull(),
    draft: json("draft").$type<ScheduleDefinition>().notNull(),
    published: json("published").$type<ScheduleDefinition>(),
    version: int("version").notNull().default(1),
    archived: boolean("archived").notNull().default(false),
    updatedAt: recordedAt("updated_at"),
  },
  (t) => [
    foreignKey({
      name: "calendar_schedule_calendar_scope",
      columns: [t.calendarId, t.organizationId],
      foreignColumns: [calendar.id, calendar.organizationId],
    }),
    index("schedule_calendar").on(t.calendarId, t.organizationId),
    index("schedule_org").on(t.organizationId),
    check("schedule_version", sql`${t.version} > 0`),
  ],
);

export const calendarPage = mysqlTable("calendar_page", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organization.id),
  draft: json("draft").$type<CalendarPageDefinition>().notNull(),
  published: json("published").$type<CalendarPageDefinition>(),
  version: int("version").notNull().default(1),
});

export const calendarSubscription = mysqlTable(
  "calendar_subscription",
  {
    emailVersion: uuid("email_version")
      .notNull()
      .$defaultFn(() => randomUUID()),
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    calendarId: uuid("calendar_id").notNull(),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id),
    active: boolean("active").notNull().default(true),
    email: boolean("email").notNull().default(true),
    updates: boolean("updates").notNull().default(true),
    reminderMinutes: int("reminder_minutes").notNull().default(1440),
    fingerprint: freeText("fingerprint").notNull(),
    subscribedAt: recordedAt("subscribed_at"),
    checkedAt: recordedAt("checked_at"),
  },
  (t) => [
    unique("calendar_subscriber").on(t.calendarId, t.userId),
    unique("calendar_subscription_scope").on(t.id, t.organizationId),
    foreignKey({
      name: "calendar_subscription_calendar_scope",
      columns: [t.calendarId, t.organizationId],
      foreignColumns: [calendar.id, calendar.organizationId],
    }),
    index("calendar_subscription_user").on(t.userId),
    index("calendar_subscription_queue").on(t.active, t.checkedAt),
    index("calendar_subscription_org").on(t.organizationId),
    check("calendar_reminder", sql`${t.reminderMinutes} in (0,60,1440)`),
  ],
);

export const calendarNotification = mysqlTable(
  "calendar_notification",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    subscriptionId: uuid("subscription_id").notNull(),
    key: varchar("key", { length: 255 }).notNull(),
    kind: varchar("kind", { length: 32, enum: ["update", "reminder"] }).notNull(),
    status: varchar("status", {
      length: 32,
      enum: ["pending", "processing", "sent", "cancelled", "failed"],
    })
      .notNull()
      .default("pending"),
    attempts: int("attempts").notNull().default(0),
    availableAt: recordedAt("available_at"),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: instant("lease_expires_at"),
    createdAt: recordedAt("created_at"),
    readAt: instant("read_at"),
  },
  (t) => [
    unique("calendar_notice_key").on(t.subscriptionId, t.key),
    foreignKey({
      name: "calendar_notification_subscription_scope",
      columns: [t.subscriptionId, t.organizationId],
      foreignColumns: [
        calendarSubscription.id,
        calendarSubscription.organizationId,
      ],
    }),
    index("calendar_notice_queue").on(t.status, t.availableAt),
    index("calendar_notice_org").on(t.organizationId),
    check("calendar_notice_kind", sql`${t.kind} in ('update','reminder')`),
    check(
      "calendar_notice_status",
      sql`${t.status} in ('pending','processing','sent','cancelled','failed')`,
    ),
    check("calendar_notice_attempts", sql`${t.attempts} between 0 and 5`),
  ],
);
