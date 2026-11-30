import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  type MySqlTableExtraConfigValue,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { clubEvent } from "./events";
import { identifier, json, recordedAt, uuid, uuidKey } from "./columns";

// Mirrors db/schema/event-prizes.ts plus the publication pointer from reviewed SQL.
export const eventPrize = mysqlTable(
  "event_prize",
  {
    id: uuidKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    draft: json("draft").notNull(),
    version: int("version").notNull().default(1),
    publishedRevisionId: uuid("published_revision_id"),
  },
  // Annotated: the published pointer makes the prize and revision mutually referential.
  (t): MySqlTableExtraConfigValue[] => [
    unique("prize_scope").on(t.id, t.eventId, t.organizationId),
    index("prize_event").on(t.eventId),
    foreignKey({
      name: "event_prize_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "prize_published_revision_scope",
      columns: [t.publishedRevisionId, t.id, t.eventId, t.organizationId],
      foreignColumns: [
        eventPrizeRevision.id,
        eventPrizeRevision.prizeId,
        eventPrizeRevision.eventId,
        eventPrizeRevision.organizationId,
      ],
    }),
    check("prize_version", sql`${t.version} > 0`),
  ],
);

export const eventPrizeRevision = mysqlTable(
  "event_prize_revision",
  {
    id: uuidKey(),
    prizeId: uuid("prize_id").notNull(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    snapshot: json("snapshot").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    unique("prize_revision_scope").on(
      t.id,
      t.prizeId,
      t.eventId,
      t.organizationId,
    ),
    index("prize_revision_history").on(t.prizeId, t.createdAt),
    foreignKey({
      name: "event_prize_revision_prize_scope",
      columns: [t.prizeId, t.eventId, t.organizationId],
      foreignColumns: [
        eventPrize.id,
        eventPrize.eventId,
        eventPrize.organizationId,
      ],
    }),
  ],
);
