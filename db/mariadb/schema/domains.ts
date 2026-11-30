import {
  foreignKey,
  index,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { clubEvent } from "./events";
import { freeText, instant, recordedAt, uuid, uuidKey } from "./columns";

export const siteDomain = mysqlTable(
  "site_domain",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    hostname: varchar("hostname", { length: 255 }).notNull(),
    eventId: uuid("event_id"),
    challenge: freeText("challenge").notNull(),
    verifiedAt: instant("verified_at"),
    lastCheckedAt: instant("last_checked_at"),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    unique("site_domain_host").on(table.hostname),
    index("site_domain_organization").on(table.organizationId),
    foreignKey({
      name: "site_domain_event_scope",
      columns: [table.eventId, table.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
  ],
);
