import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  primaryKey,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { eventPrize } from "./event-prizes";
import { clubEvent } from "./events";
import {
  freeText,
  identifier,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Frozen rules/eligibility and results are immutable; reviews append lifecycle decisions. */
export const eventDraw = mysqlTable(
  "event_draw",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    eventId: uuid("event_id").notNull(),
    mode: varchar("mode", { length: 32, enum: ["demo"] })
      .notNull()
      .default("demo"),
    snapshot: json("snapshot").notNull(),
    digest: freeText("digest").notNull(),
    requestId: uuid("request_id").notNull(),
    requestHash: freeText("request_hash").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    unique("draw_scope").on(t.id, t.eventId, t.organizationId),
    unique("draw_request").on(t.organizationId, t.requestId),
    index("draw_event").on(t.eventId, t.organizationId),
    index("draw_creator").on(t.createdBy),
    foreignKey({
      name: "event_draw_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    check(
      "draw_demo_only",
      sql`${t.mode} = 'demo' and json_value(${t.snapshot},'$.mode') = 'demo'`,
    ),
    check("draw_digest", sql`${t.digest} regexp '^[a-f0-9]{64}$'`),
  ],
);

export const eventDrawResult = mysqlTable(
  "event_draw_result",
  {
    drawId: uuid("draw_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    eventId: uuid("event_id").notNull(),
    awards: json("awards").notNull(),
    digest: freeText("digest").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    index("draw_result_event").on(t.eventId, t.organizationId),
    index("draw_result_creator").on(t.createdBy),
    foreignKey({
      name: "event_draw_result_draw_scope",
      columns: [t.drawId, t.eventId, t.organizationId],
      foreignColumns: [eventDraw.id, eventDraw.eventId, eventDraw.organizationId],
    }),
    check("draw_result_digest", sql`${t.digest} regexp '^[a-f0-9]{64}$'`),
  ],
);

export const eventDrawReview = mysqlTable(
  "event_draw_review",
  {
    id: uuidKey(),
    drawId: uuid("draw_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    eventId: uuid("event_id").notNull(),
    version: int("version").notNull(),
    operation: varchar("operation", {
      length: 32,
      enum: ["cancel", "publish", "unpublish"],
    }).notNull(),
    reason: freeText("reason").notNull(),
    publicWinners: json("public_winners").notNull(),
    requestId: uuid("request_id").notNull(),
    requestHash: freeText("request_hash").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    unique("draw_review_version").on(t.drawId, t.version),
    unique("draw_review_request").on(t.organizationId, t.requestId),
    index("draw_review_event").on(t.eventId, t.organizationId),
    index("draw_review_creator").on(t.createdBy),
    foreignKey({
      name: "event_draw_review_draw_scope",
      columns: [t.drawId, t.eventId, t.organizationId],
      foreignColumns: [eventDraw.id, eventDraw.eventId, eventDraw.organizationId],
    }),
    check("draw_review_version_positive", sql`${t.version} > 0`),
    check(
      "draw_review_operation",
      sql`${t.operation} in ('cancel','publish','unpublish')`,
    ),
    check(
      "draw_review_reason",
      sql`char_length(trim(${t.reason})) between 5 and 1000`,
    ),
    check(
      "draw_review_publication",
      sql`json_type(${t.publicWinners}) = 'ARRAY' and (${t.operation} = 'publish' or json_length(${t.publicWinners}) = 0)`,
    ),
  ],
);

/** Current reservations prevent two active draws from awarding the same prize unit. */
export const eventDrawSlot = mysqlTable(
  "event_draw_slot",
  {
    drawId: uuid("draw_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    eventId: uuid("event_id").notNull(),
    prizeId: uuid("prize_id").notNull(),
    unit: int("unit").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.drawId, t.prizeId, t.unit] }),
    unique("draw_reserved_prize_unit").on(t.prizeId, t.unit),
    index("draw_slot_event").on(t.eventId, t.organizationId),
    foreignKey({
      name: "event_draw_slot_draw_scope",
      columns: [t.drawId, t.eventId, t.organizationId],
      foreignColumns: [eventDraw.id, eventDraw.eventId, eventDraw.organizationId],
    }),
    foreignKey({
      name: "event_draw_slot_prize_scope",
      columns: [t.prizeId, t.eventId, t.organizationId],
      foreignColumns: [eventPrize.id, eventPrize.eventId, eventPrize.organizationId],
    }),
    check("draw_slot_unit", sql`${t.unit} between 1 and 10000`),
  ],
);
