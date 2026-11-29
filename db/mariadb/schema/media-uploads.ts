import { sql } from "drizzle-orm";
import {
  check,
  index,
  int,
  mysqlTable,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import {
  emptyJsonObject,
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";
import type { UploadSessionInput } from "../../../src/features/media/upload_schemas";

/** Actor-bound receipts are retained after file deletion; a retry cannot recreate deleted media. */
export const mediaUploadSession = mysqlTable(
  "media_upload_session",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    actorUserId: identifier("actor_user_id")
      .notNull()
      .references(() => user.id),
    requestId: uuid("request_id").notNull(),
    inputHash: freeText("input_hash").notNull(),
    input: json("input").$type<UploadSessionInput>().notNull(),
    size: int("size").notNull(),
    chunkSize: int("chunk_size").notNull().default(4194304),
    chunks: json("chunks")
      .$type<Record<string, { key?: string; hash: string; retryAfter?: string }>>()
      .notNull()
      .default(emptyJsonObject),
    status: varchar("status", {
      length: 32,
      enum: ["uploading", "complete", "cancelled"],
    })
      .notNull()
      .default("uploading"),
    assetId: uuid("asset_id"),
    expiresAt: instant("expires_at").notNull(),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    unique("media_upload_request").on(table.organizationId, table.requestId),
    index("media_upload_expiry").on(table.expiresAt),
    check(
      "media_upload_size",
      sql`${table.size} > 0 and ${table.size} <= 524288000`,
    ),
    check("media_upload_chunk_size", sql`${table.chunkSize} in (65536,4194304)`),
    check("media_upload_hash", sql`${table.inputHash} regexp '^[a-f0-9]{64}$'`),
    check(
      "media_upload_status",
      sql`${table.status} in ('uploading','complete','cancelled')`,
    ),
  ],
);
