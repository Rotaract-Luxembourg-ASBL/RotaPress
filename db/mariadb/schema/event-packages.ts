import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  unique,
  varchar,
  type MySqlTableExtraConfigValue,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { clubEvent } from "./events";
import {
  freeText,
  identifier,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/event-packages.ts plus the publication pointer from reviewed SQL.
export const eventPackageSource = mysqlTable(
  "event_package_source",
  {
    id: uuidKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    label: freeText("label").notNull(),
    url: varchar("url", { length: 255 }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    version: int("version").notNull().default(1),
  },
  (t) => [
    unique("package_source_scope").on(t.id, t.eventId, t.organizationId),
    unique("package_source_url").on(t.eventId, t.url),
    foreignKey({
      name: "event_package_source_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    check("package_source_version", sql`${t.version} > 0`),
    check(
      "package_source_label",
      sql`char_length(${t.label}) between 1 and 120`,
    ),
    check(
      "package_source_url_format",
      sql`${t.url} regexp '^https://luma[.]com/[A-Za-z0-9][A-Za-z0-9_-]{0,199}$'`,
    ),
  ],
);

export const eventPackage = mysqlTable(
  "event_package",
  {
    id: uuidKey(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    draft: json("draft").notNull(),
    sourceId: uuid("source_id"),
    version: int("version").notNull().default(1),
    publishedRevisionId: uuid("published_revision_id"),
  },
  // Annotated: the published pointer makes the package and revision mutually referential.
  (t): MySqlTableExtraConfigValue[] => [
    unique("package_scope").on(t.id, t.eventId, t.organizationId),
    index("package_event").on(t.eventId),
    index("package_source").on(t.sourceId),
    foreignKey({
      name: "event_package_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "event_package_source_scope",
      columns: [t.sourceId, t.eventId, t.organizationId],
      foreignColumns: [
        eventPackageSource.id,
        eventPackageSource.eventId,
        eventPackageSource.organizationId,
      ],
    }),
    foreignKey({
      name: "package_published_revision_scope",
      columns: [t.publishedRevisionId, t.id, t.eventId, t.organizationId],
      foreignColumns: [
        eventPackageRevision.id,
        eventPackageRevision.packageId,
        eventPackageRevision.eventId,
        eventPackageRevision.organizationId,
      ],
    }),
    check("package_version", sql`${t.version} > 0`),
  ],
);

export const eventPackageRevision = mysqlTable(
  "event_package_revision",
  {
    id: uuidKey(),
    packageId: uuid("package_id").notNull(),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    snapshot: json("snapshot").notNull(),
    sourceId: uuid("source_id"),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
  },
  (t) => [
    unique("package_revision_scope").on(
      t.id,
      t.packageId,
      t.eventId,
      t.organizationId,
    ),
    index("package_revision_history").on(t.packageId, t.createdAt),
    index("package_revision_source").on(t.sourceId),
    foreignKey({
      name: "event_package_revision_package_scope",
      columns: [t.packageId, t.eventId, t.organizationId],
      foreignColumns: [
        eventPackage.id,
        eventPackage.eventId,
        eventPackage.organizationId,
      ],
    }),
    foreignKey({
      name: "event_package_revision_source_scope",
      columns: [t.sourceId, t.eventId, t.organizationId],
      foreignColumns: [
        eventPackageSource.id,
        eventPackageSource.eventId,
        eventPackageSource.organizationId,
      ],
    }),
  ],
);
