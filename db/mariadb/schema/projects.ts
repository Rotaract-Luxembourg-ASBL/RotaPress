import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  int,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { json, recordedAt, uuid, uuidKey } from "./columns";

export const project = mysqlTable(
  "project",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    slug: varchar("slug", { length: 180 }).notNull(),
    version: int("version").notNull().default(1),
    draft: json("draft").notNull(),
    published: json("published"),
    archived: boolean("archived").notNull().default(false),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    unique("project_organization_slug").on(table.organizationId, table.slug),
    index("project_organization_updated").on(
      table.organizationId,
      table.updatedAt,
    ),
    check("project_version_positive", sql`${table.version} > 0`),
    check(
      "project_slug",
      sql`${table.slug} regexp '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${table.slug}) <= 180`,
    ),
    check(
      "project_archived_private",
      sql`${table.archived} = 0 or ${table.published} is null`,
    ),
  ],
);
