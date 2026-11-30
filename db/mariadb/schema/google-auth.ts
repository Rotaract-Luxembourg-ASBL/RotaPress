import { sql } from "drizzle-orm";
import { boolean, check, int, mysqlTable } from "drizzle-orm/mysql-core";
import { organization } from "./club";
import { freeText, instant, recordedAt, uuid } from "./columns";

// A retained disabled row deliberately overrides any legacy environment credential.
export const googleAuthConfiguration = mysqlTable(
  "google_auth_configuration",
  {
    organizationId: uuid("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    version: int("version").notNull().default(1),
    clientId: freeText("client_id"),
    hostedDomain: freeText("hosted_domain").notNull().default(""),
    clientSecret: freeText("client_secret"),
    enabled: boolean("enabled").notNull().default(false),
    verifiedAt: instant("verified_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    check("google_auth_version", sql`${table.version} > 0`),
    check(
      "google_auth_credentials",
      sql`${table.clientId} is null = (${table.clientSecret} is null)`,
    ),
    check(
      "google_auth_enabled",
      sql`${table.enabled} = 0 or ${table.clientSecret} is not null`,
    ),
  ],
);
