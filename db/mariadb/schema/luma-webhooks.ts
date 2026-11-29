import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  int,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { organization } from "./club";
import {
  emptyJsonArray,
  freeText,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/luma-webhooks.ts; the PostgreSQL text[] becomes a JSON array.
export const lumaWebhook = mysqlTable(
  "luma_webhook",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    secret: freeText("secret"),
    enabled: boolean("enabled").notNull().default(false),
    eventTypes: json("event_types")
      .$type<string[]>()
      .notNull()
      .default(emptyJsonArray),
    version: int("version").notNull().default(1),
  },
  (t) => [
    unique("luma_webhook_organization").on(t.organizationId),
    check("luma_webhook_version", sql`${t.version} > 0`),
    check(
      "luma_webhook_enabled",
      sql`${t.enabled} = 0 or ${t.secret} is not null and json_length(${t.eventTypes}) > 0`,
    ),
    check(
      "luma_webhook_types",
      sql`json_type(${t.eventTypes}) = 'ARRAY' and json_contains('["event.created","event.updated","event.canceled","guest.registered","guest.updated","guest.refunded"]',${t.eventTypes})`,
    ),
  ],
);

// Never retain a request body, signing header, guest identity or payment fields.
export const lumaWebhookReceipt = mysqlTable(
  "luma_webhook_receipt",
  {
    id: uuidKey(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => lumaWebhook.id),
    bodyHash: varchar("body_hash", { length: 64 }).notNull(),
    eventType: freeText("event_type").notNull(),
    providerEventId: freeText("provider_event_id").notNull(),
    receivedAt: recordedAt("received_at"),
  },
  (t) => [
    unique("luma_webhook_delivery_body").on(t.webhookId, t.bodyHash),
    index("luma_webhook_receipt_recent").on(t.webhookId, t.receivedAt),
    check("luma_webhook_body_hash", sql`${t.bodyHash} regexp '^[a-f0-9]{64}$'`),
  ],
);
