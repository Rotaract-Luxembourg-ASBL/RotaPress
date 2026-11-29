import { mysqlTable, primaryKey } from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import { freeText, identifier, json, recordedAt, uuid } from "./columns";

/** Receipts make content imports atomic and safe to retry; no source HTML is stored. */
export const automationImport = mysqlTable(
  "automation_import",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    requestId: uuid("request_id").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    inputHash: freeText("input_hash").notNull(),
    receipt: json("receipt").notNull(),
    createdAt: recordedAt("created_at"),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.requestId] })],
);
