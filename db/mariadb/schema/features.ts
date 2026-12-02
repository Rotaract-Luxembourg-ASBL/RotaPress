import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  int,
  mysqlTable,
  primaryKey,
  varchar,
} from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { instant, uuid } from "./columns";

/** Club-wide availability; event modules retain their own saved configuration. */
export const clubFeature = mysqlTable(
  "feature",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    key: varchar("key", {
      length: 32,
      enum: ["forms", "events", "calendar", "projects", "member_portal"],
    }).notNull(),
    enabled: boolean("enabled").notNull(),
    version: int("version").notNull(),
    lastDisabledAt: instant("last_disabled_at"),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.key] }),
    check(
      "feature_key",
      sql`${t.key} in ('forms', 'events', 'calendar', 'projects', 'member_portal')`,
    ),
    check("feature_version", sql`${t.version} > 0`),
    check(
      "feature_disabled_at",
      sql`${t.enabled} <> 0 or ${t.lastDisabledAt} is not null`,
    ),
  ],
);
