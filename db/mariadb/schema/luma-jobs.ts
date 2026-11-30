import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { lumaConnection } from "./integrations";
import { lumaApiEvent } from "./luma-sync";
import {
  freeText,
  identifier,
  instant,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Delivery metadata only; credentials and provider guest data never enter a job. */
export const lumaReconciliationJob = mysqlTable(
  "luma_reconciliation_job",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    eventId: uuid("event_id").notNull(),
    sourceId: uuid("source_id").notNull(),
    sourceVersion: int("source_version").notNull(),
    connectionId: uuid("connection_id").notNull(),
    connectionVersion: int("connection_version").notNull(),
    eventVersion: int("event_version").notNull(),
    registrationVersion: int("registration_version").notNull(),
    requestedVersion: int("requested_version").notNull(),
    linkVersion: int("link_version").notNull(),
    requestId: uuid("request_id").notNull(),
    requestedBy: identifier("requested_by")
      .notNull()
      .references(() => user.id),
    // A library session identifier, never a bearer token. Receipts survive sign-out.
    sessionId: freeText("session_id").notNull(),
    dueAt: instant("due_at").notNull(),
    availableAt: instant("available_at").notNull(),
    createdAt: recordedAt("created_at"),
    finishedAt: instant("finished_at"),
    status: varchar("status", {
      length: 32,
      enum: ["pending", "processing", "succeeded", "cancelled", "failed"],
    })
      .notNull()
      .default("pending"),
    attempts: int("attempts").notNull().default(0),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: instant("lease_expires_at"),
    errorCode: freeText("error_code"),
    activeSourceId: uuid("active_source_id").generatedAlwaysAs(
      sql`case when \`status\` in ('pending','processing') then \`source_id\` end`,
      { mode: "stored" },
    ),
  },
  (t) => [
    foreignKey({
      name: "luma_job_api_source_scope",
      columns: [t.sourceId, t.eventId, t.organizationId],
      foreignColumns: [
        lumaApiEvent.sourceId,
        lumaApiEvent.eventId,
        lumaApiEvent.organizationId,
      ],
    }),
    foreignKey({
      name: "luma_job_connection_scope",
      columns: [t.connectionId, t.organizationId],
      foreignColumns: [lumaConnection.id, lumaConnection.organizationId],
    }),
    unique("luma_job_request").on(t.organizationId, t.requestId),
    uniqueIndex("luma_job_active").on(t.activeSourceId),
    index("luma_job_due").on(t.status, t.availableAt),
    index("luma_job_history").on(t.sourceId, t.createdAt),
    check(
      "luma_job_status",
      sql`${t.status} in ('pending','processing','succeeded','cancelled','failed')`,
    ),
    check("luma_job_attempts", sql`${t.attempts} between 0 and 3`),
    check(
      "luma_job_versions",
      sql`${t.sourceVersion} > 0 and ${t.connectionVersion} > 0 and ${t.eventVersion} > 0 and ${t.registrationVersion} >= 0 and ${t.requestedVersion} > 0 and ${t.linkVersion} >= ${t.requestedVersion}`,
    ),
    check(
      "luma_job_lease",
      sql`${t.status} = 'processing' and ${t.leaseToken} is not null and ${t.leaseExpiresAt} is not null or ${t.status} <> 'processing' and ${t.leaseToken} is null and ${t.leaseExpiresAt} is null`,
    ),
    check(
      "luma_job_completion",
      sql`${t.status} in ('pending','processing') = (${t.finishedAt} is null)`,
    ),
  ],
);
