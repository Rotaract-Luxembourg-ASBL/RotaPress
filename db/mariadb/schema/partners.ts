import { sql } from "drizzle-orm";
import { check, index, int, mysqlTable } from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { json, recordedAt, uuid, uuidKey } from "./columns";

export const partner = mysqlTable(
  "partner",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    version: int("version").notNull().default(1),
    draft: json("draft").notNull(),
    published: json("published"),
    previous: json("previous"),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    index("partner_organization").on(table.organizationId),
    check("partner_version_positive", sql`${table.version} > 0`),
  ],
);
