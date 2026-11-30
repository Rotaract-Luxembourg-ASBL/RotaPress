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
import { clubEvent } from "./events";
import { lumaPurchaseRefresh } from "./luma-purchases";
import { lumaGuestProjection } from "./luma-sync";
import {
  freeText,
  identifier,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Entry identity is permanent. Quantities and decisions are append-only reviews. */
export const eventEntry = mysqlTable(
  "event_entry",
  {
    id: uuidKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    mode: varchar("mode", { length: 32, enum: ["demo"] })
      .notNull()
      .default("demo"),
    guestId: uuid("guest_id"),
    label: freeText("label").notNull(),
    reference: varchar("reference", { length: 255 }).notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
    demoEventId: uuid("demo_event_id").generatedAlwaysAs(
      sql`case when \`guest_id\` is null then \`event_id\` end`,
      { mode: "stored" },
    ),
  },
  (t) => [
    unique("entry_scope").on(t.id, t.eventId, t.organizationId),
    unique("entry_guest_scope").on(
      t.id,
      t.guestId,
      t.eventId,
      t.organizationId,
    ),
    uniqueIndex("entry_demo_reference").on(t.demoEventId, t.reference),
    // NULL guest identifiers never collide in a MariaDB unique key.
    uniqueIndex("entry_purchase_reference").on(t.guestId, t.reference),
    index("entry_event").on(t.eventId, t.organizationId),
    index("entry_creator").on(t.createdBy),
    foreignKey({
      name: "event_entry_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "event_entry_guest_scope",
      columns: [t.guestId, t.eventId, t.organizationId],
      foreignColumns: [
        lumaGuestProjection.id,
        lumaGuestProjection.eventId,
        lumaGuestProjection.organizationId,
      ],
    }),
    check("entry_demo_only", sql`${t.mode} = 'demo'`),
    check("entry_label", sql`char_length(trim(${t.label})) between 1 and 100`),
    check(
      "entry_reference",
      sql`char_length(trim(${t.reference})) between 1 and 240`,
    ),
  ],
);

export const eventEntryReview = mysqlTable(
  "event_entry_review",
  {
    id: uuidKey(),
    entryId: uuid("entry_id").notNull(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    guestId: uuid("guest_id"),
    version: int("version").notNull(),
    quantity: int("quantity").notNull(),
    decision: varchar("decision", {
      length: 32,
      enum: ["approve", "hold", "void"],
    }).notNull(),
    reason: freeText("reason").notNull(),
    receiptId: uuid("receipt_id"),
    evidenceKey: freeText("evidence_key").notNull(),
    requestId: uuid("request_id").notNull(),
    requestHash: freeText("request_hash").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    unique("entry_review_version").on(t.entryId, t.version),
    unique("entry_review_request").on(t.organizationId, t.requestId),
    index("entry_review_event").on(t.eventId, t.organizationId),
    index("entry_review_receipt").on(t.receiptId),
    index("entry_review_creator").on(t.createdBy),
    foreignKey({
      name: "event_entry_review_entry_scope",
      columns: [t.entryId, t.eventId, t.organizationId],
      foreignColumns: [
        eventEntry.id,
        eventEntry.eventId,
        eventEntry.organizationId,
      ],
    }),
    foreignKey({
      name: "entry_review_guest_scope",
      columns: [t.entryId, t.guestId, t.eventId, t.organizationId],
      foreignColumns: [
        eventEntry.id,
        eventEntry.guestId,
        eventEntry.eventId,
        eventEntry.organizationId,
      ],
    }),
    foreignKey({
      name: "entry_review_receipt_scope",
      columns: [t.receiptId, t.guestId, t.eventId, t.organizationId],
      foreignColumns: [
        lumaPurchaseRefresh.id,
        lumaPurchaseRefresh.guestId,
        lumaPurchaseRefresh.eventId,
        lumaPurchaseRefresh.organizationId,
      ],
    }),
    check("entry_review_version_positive", sql`${t.version} > 0`),
    check("entry_review_quantity", sql`${t.quantity} between 1 and 10000`),
    check(
      "entry_review_decision",
      sql`${t.decision} in ('approve','hold','void')`,
    ),
    check(
      "entry_review_reason",
      sql`char_length(trim(${t.reason})) between 5 and 1000`,
    ),
    check(
      "entry_review_receipt_guest",
      sql`${t.receiptId} is null or ${t.guestId} is not null`,
    ),
  ],
);
