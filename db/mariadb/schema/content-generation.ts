import { randomUUID } from "node:crypto";
import { mysqlTable } from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { instant, uuid } from "./columns";

/** An operator reset invalidates old content requests without changing identity or grants. */
export const contentGeneration = mysqlTable("content_generation", {
  organizationId: uuid("organization_id")
    .primaryKey()
    .references(() => organization.id),
  generation: uuid("generation")
    .notNull()
    .$defaultFn(() => randomUUID()),
  resetAt: instant("reset_at"),
});
