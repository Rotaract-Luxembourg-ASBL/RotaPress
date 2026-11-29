import { sql } from "drizzle-orm";
import {
  boolean,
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
import { organization } from "./club";
import {
  emptyJsonArray,
  freeText,
  identifier,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/media.ts.
export const mediaAsset = mysqlTable(
  "media_asset",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    storageKey: varchar("storage_key", { length: 255 }).notNull().unique(),
    storageDriver: varchar("storage_driver", { length: 32 })
      .notNull()
      .default("local"),
    visibility: varchar("visibility", {
      length: 32,
      enum: ["private", "public"],
    })
      .notNull()
      .default("private"),
    uploaderId: identifier("uploader_id")
      .notNull()
      .references(() => user.id),
    kind: varchar("kind", {
      length: 32,
      enum: ["image", "document", "audio", "video"],
    })
      .notNull()
      .default("image"),
    mimeType: varchar("mime_type", {
      length: 64,
      enum: [
        "image/webp",
        "application/pdf",
        "audio/mpeg",
        "audio/mp4",
        "video/mp4",
        "video/webm",
      ],
    })
      .notNull()
      .default("image/webp"),
    originalName: freeText("original_name").notNull(),
    size: int("size").notNull(),
    width: int("width"),
    height: int("height"),
    title: freeText("title").notNull().default(""),
    alt: freeText("alt").notNull().default(""),
    caption: freeText("caption").notNull().default(""),
    tags: json("tags").$type<string[]>().notNull().default(emptyJsonArray),
    collection: freeText("collection").notNull().default(""),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    unique("media_asset_scope").on(table.id, table.organizationId),
    index("media_asset_organization_created").on(
      table.organizationId,
      table.createdAt,
    ),
    check(
      "media_asset_visibility",
      sql`${table.visibility} in ('private','public')`,
    ),
    check("media_asset_driver", sql`${table.storageDriver} = 'local'`),
    check(
      "media_asset_mime",
      sql`${table.kind} = 'image' and ${table.mimeType} = 'image/webp' or ${table.kind} = 'document' and ${table.mimeType} = 'application/pdf' or ${table.kind} = 'audio' and ${table.mimeType} in ('audio/mpeg','audio/mp4') or ${table.kind} = 'video' and ${table.mimeType} in ('video/mp4','video/webm')`,
    ),
    check(
      "media_asset_size",
      sql`${table.size} > 0 and ${table.size} <= case ${table.kind} when 'image' then 5242880 when 'document' then 26214400 when 'audio' then 104857600 when 'video' then 524288000 else 0 end`,
    ),
    check(
      "media_asset_pixels",
      sql`${table.kind} in ('image','video') and ${table.width} is not null and ${table.height} is not null and ${table.width} > 0 and ${table.height} > 0 and ${table.width} * ${table.height} <= 20000000 or ${table.kind} in ('document','audio') and ${table.width} is null and ${table.height} is null`,
    ),
  ],
);

// Immutable revision references preserve restore integrity. Active publication
// references additionally prevent making an in-use public image private.
export const mediaUsage = mysqlTable(
  "media_usage",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    ownerKey: varchar("owner_key", { length: 255 }).notNull(),
    assetId: uuid("asset_id").notNull(),
    published: boolean("published").notNull().default(false),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.ownerKey, table.assetId],
    }),
    foreignKey({
      name: "media_usage_asset_scope",
      columns: [table.assetId, table.organizationId],
      foreignColumns: [mediaAsset.id, mediaAsset.organizationId],
    }),
    index("media_usage_asset").on(table.organizationId, table.assetId),
  ],
);

// Durable actor-bound retry receipts survive deletion of the uploaded asset.
// Asset IDs intentionally have no FK: replay must fail rather than upload again
// after an owner deliberately deletes an unused file.
export const automationMediaUpload = mysqlTable(
  "automation_media_upload",
  {
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    requestId: uuid("request_id").notNull(),
    actorUserId: identifier("actor_user_id")
      .notNull()
      .references(() => user.id),
    inputHash: freeText("input_hash").notNull(),
    assetId: uuid("asset_id").notNull(),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.requestId] }),
    check(
      "automation_media_upload_hash",
      sql`${table.inputHash} regexp '^[a-f0-9]{64}$'`,
    ),
  ],
);
