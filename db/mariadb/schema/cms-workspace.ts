import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  primaryKey,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { cmsContent, cmsRevision, cmsVariant } from "./cms";
import { identifier, json, recordedAt, uuid } from "./columns";

/** Organization only: moving a page never changes its public address. */
export const cmsPagePlacement = mysqlTable(
  "cms_page_placement",
  {
    contentId: uuid("content_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    parentId: uuid("parent_id"),
    position: int("position").notNull().default(0),
    version: int("version").notNull().default(1),
  },
  (t) => [
    foreignKey({
      name: "cms_page_placement_content_scope",
      columns: [t.contentId, t.organizationId],
      foreignColumns: [cmsContent.id, cmsContent.organizationId],
    }),
    foreignKey({
      name: "cms_page_placement_parent_scope",
      columns: [t.parentId, t.organizationId],
      foreignColumns: [cmsContent.id, cmsContent.organizationId],
    }),
    check(
      "cms_page_not_own_parent",
      sql`${t.parentId} is null or ${t.parentId} <> ${t.contentId}`,
    ),
    check(
      "cms_page_placement_version",
      sql`${t.version} > 0 and ${t.position} >= 0`,
    ),
    index("cms_page_placement_parent").on(
      t.organizationId,
      t.parentId,
      t.position,
    ),
  ],
);

/** Private recovery checkpoints do not publish or append immutable revisions. */
export const cmsEditorCheckpoint = mysqlTable(
  "cms_editor_checkpoint",
  {
    actorId: identifier("actor_id")
      .notNull()
      .references(() => user.id),
    organizationId: uuid("organization_id").notNull(),
    contentId: uuid("content_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    baseRevisionId: uuid("base_revision_id").notNull(),
    document: json("document").notNull(),
    version: int("version").notNull().default(1),
    updatedAt: recordedAt("updated_at"),
  },
  (t) => [
    primaryKey({ columns: [t.actorId, t.variantId] }),
    foreignKey({
      name: "cms_editor_checkpoint_variant_scope",
      columns: [t.variantId, t.contentId, t.organizationId],
      foreignColumns: [
        cmsVariant.id,
        cmsVariant.contentId,
        cmsVariant.organizationId,
      ],
    }),
    foreignKey({
      name: "cms_editor_checkpoint_revision_scope",
      columns: [t.baseRevisionId, t.variantId],
      foreignColumns: [cmsRevision.id, cmsRevision.variantId],
    }),
    check("cms_editor_checkpoint_version", sql`${t.version} > 0`),
    index("cms_editor_checkpoint_content").on(t.organizationId, t.contentId),
  ],
);
