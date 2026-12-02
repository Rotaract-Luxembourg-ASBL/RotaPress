import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  uniqueIndex,
  varchar,
  type MySqlTableExtraConfigValue,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { organization } from "./club";
import { eventModule } from "./events";
import {
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/cms.ts plus the draft/live pointers PostgreSQL adds in reviewed SQL.
export const cmsContent = mysqlTable(
  "cms_content",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    kind: varchar("kind", {
      length: 32,
      enum: ["page", "section", "header", "footer"],
    }).notNull(),
    eventId: uuid("event_id"),
    moduleKey: varchar("module_key", {
      length: 32,
      enum: ["website", "gallery", "sponsors"],
    }),
    archivedAt: instant("archived_at"),
    createdAt: recordedAt("created_at"),
    activeEventId: uuid("active_event_id").generatedAlwaysAs(
      sql`case when \`archived_at\` is null then \`event_id\` end`,
      { mode: "stored" },
    ),
  },
  (table) => [
    unique("cms_content_id_org").on(table.id, table.organizationId),
    foreignKey({
      name: "cms_content_event_module_scope",
      columns: [table.eventId, table.moduleKey, table.organizationId],
      foreignColumns: [
        eventModule.eventId,
        eventModule.key,
        eventModule.organizationId,
      ],
    }),
    check(
      "cms_event_scope",
      sql`${table.eventId} is null and ${table.moduleKey} is null or ${table.eventId} is not null and ${table.moduleKey} is not null and ${table.kind} = 'page'`,
    ),
    index("cms_event_scope_index").on(table.eventId, table.moduleKey),
    uniqueIndex("cms_event_module_page").on(
      table.activeEventId,
      table.moduleKey,
    ),
    check(
      "cms_content_kind",
      sql`${table.kind} in ('page','section','header','footer')`,
    ),
  ],
);

export const cmsVariant = mysqlTable(
  "cms_variant",
  {
    id: uuidKey(),
    contentId: uuid("content_id").notNull(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    locale: varchar("locale", { length: 8, enum: ["en", "fr", "lb"] }).notNull(),
    draftRevisionId: uuid("draft_revision_id"),
    publishedRevisionId: uuid("published_revision_id"),
    publicationVersion: int("publication_version").notNull().default(0),
    publishedSlug: varchar("published_slug", { length: 255 }),
    homeEverPublished: boolean("home_ever_published").notNull().default(false),
    // Set by the first publication and kept afterwards: the default story date.
    firstPublishedAt: instant("first_published_at"),
  },
  // Annotated: the revision pointers make cms_variant and cms_revision mutually referential.
  (table): MySqlTableExtraConfigValue[] => [
    unique("cms_variant_content_locale").on(table.contentId, table.locale),
    unique("cms_variant_schedule_scope").on(
      table.id,
      table.contentId,
      table.organizationId,
    ),
    unique("cms_variant_published_slug").on(
      table.organizationId,
      table.locale,
      table.publishedSlug,
    ),
    foreignKey({
      name: "cms_variant_content_org",
      columns: [table.contentId, table.organizationId],
      foreignColumns: [cmsContent.id, cmsContent.organizationId],
    }),
    foreignKey({
      name: "cms_variant_draft_revision_scope",
      columns: [table.draftRevisionId, table.id],
      foreignColumns: [cmsRevision.id, cmsRevision.variantId],
    }),
    foreignKey({
      name: "cms_variant_published_revision_scope",
      columns: [table.publishedRevisionId, table.id],
      foreignColumns: [cmsRevision.id, cmsRevision.variantId],
    }),
    check("cms_variant_locale", sql`${table.locale} in ('en','fr','lb')`),
    check(
      "cms_variant_slug_publication",
      sql`${table.publishedSlug} is null or ${table.publishedRevisionId} is not null`,
    ),
  ],
);

export const cmsRevision = mysqlTable(
  "cms_revision",
  {
    id: uuidKey(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => cmsVariant.id),
    title: freeText("title").notNull(),
    slug: freeText("slug").notNull(),
    description: freeText("description").notNull().default(""),
    socialImageId: uuid("social_image_id"),
    data: json("data").notNull(),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    unique("cms_revision_id_variant").on(table.id, table.variantId),
    index("cms_revision_variant_created").on(table.variantId, table.createdAt),
  ],
);

export const cmsSite = mysqlTable(
  "cms_site",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    locale: varchar("locale", { length: 8, enum: ["en", "fr", "lb"] }).notNull(),
    version: int("version").notNull().default(1),
    draft: json("draft").notNull(),
    published: json("published"),
    previousAppearance: json("previous_appearance"),
    eventsDirectoryDraft: json("events_directory_draft"),
    eventsDirectoryPublished: json("events_directory_published"),
    eventsDirectoryVersion: int("events_directory_version").notNull().default(0),
  },
  (table) => [
    unique("cms_site_organization_locale").on(
      table.organizationId,
      table.locale,
    ),
    check("cms_site_locale", sql`${table.locale} in ('en','fr','lb')`),
    check("cms_site_version", sql`${table.version} > 0`),
    check(
      "cms_site_events_directory_version",
      sql`${table.eventsDirectoryVersion} >= 0`,
    ),
  ],
);
