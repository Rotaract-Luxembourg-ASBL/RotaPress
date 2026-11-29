import { sql } from "drizzle-orm";
import {
  check,
  index,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import { clubEvent } from "./events";
import {
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Retired v1 proposal records, retained only for forward migration and content reset. No runtime handler consumes these records. */
export const automationProposal = mysqlTable(
  "automation_proposal",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    eventId: uuid("event_id")
      .notNull()
      .references(() => clubEvent.id),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    requestId: uuid("request_id").notNull(),
    inputHash: freeText("input_hash").notNull(),
    kind: varchar("kind", {
      length: 32,
      enum: ["registration", "feature"],
    }).notNull(),
    payload: json("payload").notNull(),
    status: varchar("status", {
      length: 32,
      enum: ["pending", "applied", "rejected"],
    })
      .notNull()
      .default("pending"),
    reviewedBy: identifier("reviewed_by").references(() => user.id),
    createdAt: recordedAt("created_at"),
    reviewedAt: instant("reviewed_at"),
  },
  (t) => [
    unique("automation_proposal_request").on(
      t.organizationId,
      t.createdBy,
      t.requestId,
    ),
    index("automation_proposal_event").on(
      t.organizationId,
      t.eventId,
      t.createdAt,
    ),
    check(
      "automation_proposal_kind",
      sql`${t.kind} in ('registration','feature')`,
    ),
    check(
      "automation_proposal_status",
      sql`${t.status} in ('pending','applied','rejected')`,
    ),
  ],
);
