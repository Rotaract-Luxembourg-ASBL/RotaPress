import { sql } from "drizzle-orm";
import { check, index, int, mysqlTable, unique } from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import {
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Exact operation receipts, not executable jobs. Reset clears results and retains retry tombstones. */
export const automationReceipt = mysqlTable(
  "automation_receipt",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    actorUserId: identifier("actor_user_id")
      .notNull()
      .references(() => user.id),
    connectionId: freeText("connection_id").notNull(),
    requestId: uuid("request_id").notNull(),
    taskId: uuid("task_id"),
    generation: uuid("generation").notNull(),
    operation: freeText("operation").notNull(),
    inputHash: freeText("input_hash").notNull(),
    result: json("result").$type<unknown>(),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    unique("automation_receipt_request").on(
      t.organizationId,
      t.actorUserId,
      t.requestId,
    ),
    index("automation_receipt_task").on(
      t.organizationId,
      t.actorUserId,
      t.taskId,
    ),
    check("automation_receipt_hash", sql`${t.inputHash} regexp '^[a-f0-9]{64}$'`),
  ],
);

/** Private short-lived CSV snapshots, never public files or bearer links. */
export const automationExport = mysqlTable(
  "automation_export",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    actorUserId: identifier("actor_user_id")
      .notNull()
      .references(() => user.id),
    connectionId: freeText("connection_id").notNull(),
    generation: uuid("generation").notNull(),
    formId: uuid("form_id").notNull(),
    data: freeText("data").notNull(),
    size: int("size").notNull(),
    sha256: freeText("sha256").notNull(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    index("automation_export_expiry").on(t.expiresAt),
    check(
      "automation_export_size",
      sql`${t.size} >= 0 and ${t.size} <= 10485760`,
    ),
    check("automation_export_hash", sql`${t.sha256} regexp '^[a-f0-9]{64}$'`),
  ],
);
