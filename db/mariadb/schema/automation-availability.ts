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
import { uuid } from "./columns";

/** Independent transport switches. Credentials never imply that an interface is enabled. */
export const automationAvailability = mysqlTable(
  "automation_availability",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    kind: varchar("kind", { length: 32, enum: ["rest", "mcp"] }).notNull(),
    enabled: boolean("enabled").notNull().default(false),
    version: int("version").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.kind] }),
    check("automation_availability_kind", sql`${t.kind} in ('rest','mcp')`),
    check("automation_availability_version", sql`${t.version} > 0`),
  ],
);
