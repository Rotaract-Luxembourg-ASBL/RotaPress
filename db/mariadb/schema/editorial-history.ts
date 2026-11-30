import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { cmsContent } from "./cms";
import { clubEvent } from "./events";
import {
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/** Append-only editorial snapshots; no participant, provider or payment records. */
export const eventRevision = mysqlTable(
  "event_revision",
  {
    id: uuidKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    eventVersion: int("event_version").notNull(),
    action: varchar("action", {
      length: 32,
      enum: ["created", "saved", "published", "restored", "baseline"],
    }).notNull(),
    fields: json("fields").notNull(),
    pages: json("pages").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    foreignKey({
      name: "event_revision_event_scope",
      columns: [table.eventId, table.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    index("event_revision_history").on(table.eventId, table.createdAt),
    check(
      "event_revision_action",
      sql`${table.action} in ('created','saved','published','restored','baseline')`,
    ),
  ],
);

/** Temporary, session-bound previews, never CMS revisions or public pointers. */
export const cmsPreview = mysqlTable(
  "cms_preview",
  {
    id: uuidKey(),
    contentId: uuid("content_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id),
    sessionId: identifier("session_id").notNull(),
    payload: json("payload").notNull(),
    expiresAt: instant("expires_at").notNull(),
  },
  (table) => [
    foreignKey({
      name: "cms_preview_content_scope",
      columns: [table.contentId, table.organizationId],
      foreignColumns: [cmsContent.id, cmsContent.organizationId],
    }),
    index("cms_preview_expiry").on(table.expiresAt),
    index("cms_preview_session").on(table.userId, table.sessionId),
  ],
);
