import { int, mysqlTable, primaryKey } from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import { identifier, json, recordedAt, uuid } from "./columns";

/** Private self-service data. Public team profiles are separately published content. */
export const memberProfile = mysqlTable(
  "member_profile",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    version: int("version").notNull().default(1),
    profile: json("profile").notNull(),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.userId] })],
);
