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
  type MySqlTableExtraConfigValue,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import { identifier, json, recordedAt, uuid, uuidKey } from "./columns";

// Mirrors db/schema/media-albums.ts plus the pointers PostgreSQL adds in reviewed SQL.
export const mediaAlbum = mysqlTable(
  "media_album",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    draftRevisionId: uuid("draft_revision_id"),
    publishedRevisionId: uuid("published_revision_id"),
    version: int("version").notNull().default(1),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  // Annotated: the revision pointers make the album and revision mutually referential.
  (table): MySqlTableExtraConfigValue[] => [
    unique("media_album_scope").on(table.id, table.organizationId),
    index("media_album_updated").on(table.organizationId, table.updatedAt),
    check("media_album_version_positive", sql`${table.version} > 0`),
    foreignKey({
      name: "media_album_draft_revision_scope",
      columns: [table.draftRevisionId, table.id, table.organizationId],
      foreignColumns: [
        mediaAlbumRevision.id,
        mediaAlbumRevision.albumId,
        mediaAlbumRevision.organizationId,
      ],
    }),
    foreignKey({
      name: "media_album_published_revision_scope",
      columns: [table.publishedRevisionId, table.id, table.organizationId],
      foreignColumns: [
        mediaAlbumRevision.id,
        mediaAlbumRevision.albumId,
        mediaAlbumRevision.organizationId,
      ],
    }),
  ],
);

export const mediaAlbumRevision = mysqlTable(
  "media_album_revision",
  {
    id: uuidKey(),
    albumId: uuid("album_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    data: json("data").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    unique("media_album_revision_scope").on(
      table.id,
      table.albumId,
      table.organizationId,
    ),
    foreignKey({
      name: "media_album_revision_album_scope",
      columns: [table.albumId, table.organizationId],
      foreignColumns: [mediaAlbum.id, mediaAlbum.organizationId],
    }).onDelete("cascade"),
    index("media_album_revision_created").on(table.albumId, table.createdAt),
  ],
);

export const mediaAlbumUsage = mysqlTable(
  "media_album_usage",
  {
    organizationId: uuid("organization_id").notNull(),
    ownerKey: varchar("owner_key", { length: 255 }).notNull(),
    albumId: uuid("album_id").notNull(),
    published: boolean("published").notNull().default(false),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.ownerKey, table.albumId],
    }),
    foreignKey({
      name: "media_album_usage_album_scope",
      columns: [table.albumId, table.organizationId],
      foreignColumns: [mediaAlbum.id, mediaAlbum.organizationId],
    }),
    index("media_album_usage_album").on(table.organizationId, table.albumId),
  ],
);
