import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { calendar } from "./calendar";
import {
  freeText,
  identifier,
  instant,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/calendar-sources.ts.
export const calendarSource = mysqlTable(
  "calendar_source",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    calendarId: uuid("calendar_id").notNull(),
    provider: freeText("provider").notNull(),
    name: freeText("name").notNull(),
    timezone: freeText("timezone").notNull(),
    endpoint: freeText("endpoint"),
    host: freeText("host"),
    draft: freeText("draft").notNull(),
    published: freeText("published"),
    version: int("version").notNull().default(1),
    enabled: boolean("enabled").notNull().default(true),
    automatic: boolean("automatic").notNull().default(false),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    sessionId: freeText("session_id").notNull(),
    authorizedAt: recordedAt("authorized_at"),
    checkedAt: instant("checked_at"),
    nextSyncAt: recordedAt("next_sync_at"),
    lastError: freeText("last_error"),
  },
  (t) => [
    foreignKey({
      name: "calendar_source_calendar_scope",
      columns: [t.calendarId, t.organizationId],
      foreignColumns: [calendar.id, calendar.organizationId],
    }),
    index("calendar_source_calendar").on(t.calendarId, t.organizationId),
    index("calendar_source_org").on(t.organizationId),
    index("calendar_source_actor").on(t.createdBy),
    index("calendar_source_queue").on(t.enabled, t.nextSyncAt),
    check("calendar_source_version", sql`${t.version} > 0`),
    check(
      "calendar_source_size",
      sql`octet_length(${t.draft}) <= 524288 and (${t.published} is null or octet_length(${t.published}) <= 524288)`,
    ),
  ],
);
