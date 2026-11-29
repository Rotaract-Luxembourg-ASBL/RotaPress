import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  int,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { clubEvent } from "./events";
import { freeText, instant, uuid, uuidKey } from "./columns";

// Mirrors db/schema/integrations.ts.
export const lumaConnection = mysqlTable(
  "luma_connection",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    credential: freeText("credential"),
    calendarId: freeText("calendar_id"),
    version: int("version").notNull().default(1),
    checkState: varchar("check_state", {
      length: 32,
      enum: ["unchecked", "checking", "verified", "failed", "disconnected"],
    })
      .notNull()
      .default("unchecked"),
    checkCode: freeText("check_code"),
    attemptedAt: instant("attempted_at"),
    checkedAt: instant("checked_at"),
    lastSuccessAt: instant("last_success_at"),
  },
  (t) => [
    unique("luma_connection_organization").on(t.organizationId),
    unique("luma_connection_scope").on(t.id, t.organizationId),
    check("luma_connection_version", sql`${t.version} > 0`),
    check(
      "luma_connection_state",
      sql`${t.checkState} in ('unchecked','checking','verified','failed','disconnected')`,
    ),
    check(
      "luma_connection_credential",
      sql`${t.checkState} = 'disconnected' = (${t.credential} is null)`,
    ),
    check(
      "luma_connection_verified",
      sql`${t.checkState} <> 'verified' or ${t.calendarId} is not null and ${t.lastSuccessAt} is not null`,
    ),
  ],
);

// Link mode stores no credentials and never contacts a provider.
export const lumaAvailability = mysqlTable(
  "luma_availability",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organization.id),
    enabled: boolean("enabled").notNull().default(false),
    version: int("version").notNull().default(1),
  },
  (t) => [check("luma_availability_version", sql`${t.version} > 0`)],
);

export const lumaEventLink = mysqlTable(
  "luma_event_link",
  {
    eventId: uuid("event_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    draftUrl: freeText("draft_url").notNull(),
    publishedUrl: freeText("published_url"),
    publishedAt: instant("published_at"),
    version: int("version").notNull().default(1),
  },
  (t) => [
    foreignKey({
      name: "luma_event_link_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    check("luma_link_version", sql`${t.version} > 0`),
    check(
      "luma_link_publication",
      sql`${t.publishedAt} is null or ${t.publishedUrl} is not null`,
    ),
    check(
      "luma_link_urls",
      sql`${t.draftUrl} regexp '^https://(luma[.]com|lu[.]ma)/[A-Za-z0-9_-]+$' and (${t.publishedUrl} is null or ${t.publishedUrl} regexp '^https://(luma[.]com|lu[.]ma)/[A-Za-z0-9_-]+$')`,
    ),
  ],
);
