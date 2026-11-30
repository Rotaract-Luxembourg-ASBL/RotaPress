import { randomUUID } from "node:crypto";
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
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { membership, organization } from "./club";
import {
  freeText,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/*
 * Mirrors db/schema/events.ts. PostgreSQL partial unique indexes become persistent
 * generated columns that are NULL outside the indexed state, plus a unique key.
 */

export const clubEvent = mysqlTable(
  "event",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    title: freeText("title").notNull(),
    slug: varchar("slug", { length: 160 })
      .notNull()
      .$defaultFn(() => `event-${randomUUID()}`),
    featured: boolean("featured").notNull().default(false),
    description: freeText("description").notNull().default(""),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at"),
    timezone: varchar("timezone", { length: 80 }).notNull(),
    venue: freeText("venue").notNull().default(""),
    visibility: varchar("visibility", {
      length: 32,
      enum: ["public", "unlisted", "private"],
    })
      .notNull()
      .default("private"),
    version: int("version").notNull().default(1),
    published: json("published"),
    publishedAt: instant("published_at"),
    archivedAt: instant("archived_at"),
    cancelledAt: instant("cancelled_at"),
    creationRequestId: uuid("creation_request_id"),
    creationReviewToken: freeText("creation_review_token"),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
    featuredOrganizationId: uuid("featured_organization_id").generatedAlwaysAs(
      sql`case when \`featured\` <> 0 then \`organization_id\` end`,
      { mode: "stored" },
    ),
  },
  (table) => [
    unique("event_scope").on(table.id, table.organizationId),
    unique("event_slug_scope").on(table.organizationId, table.slug),
    uniqueIndex("event_one_featured").on(table.featuredOrganizationId),
    check(
      "event_slug_format",
      sql`${table.slug} regexp '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${table.slug}) <= 160`,
    ),
    // NULL request identifiers never collide in a MariaDB unique key.
    uniqueIndex("event_creation_request").on(
      table.organizationId,
      table.createdBy,
      table.creationRequestId,
    ),
    check(
      "event_creation_receipt",
      sql`${table.creationRequestId} is null and ${table.creationReviewToken} is null or ${table.creationRequestId} is not null and ${table.creationReviewToken} is not null and ${table.creationReviewToken} regexp '^[a-f0-9]{64}$'`,
    ),
    index("event_organization_start").on(table.organizationId, table.startsAt),
    check(
      "event_visibility",
      sql`${table.visibility} in ('public','unlisted','private')`,
    ),
    check("event_version_positive", sql`${table.version} > 0`),
    check(
      "event_date_order",
      sql`${table.endsAt} is null or ${table.endsAt} > ${table.startsAt}`,
    ),
  ],
);

export const eventModule = mysqlTable(
  "event_module",
  {
    lastDisabledAt: instant("last_disabled_at"),
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    key: varchar("key", {
      length: 32,
      enum: [
        "website",
        "gallery",
        "sponsors",
        "forms",
        "registration",
        "portal",
        "prizes",
      ],
    }).notNull(),
    state: varchar("state", {
      length: 32,
      enum: ["enabled", "disabled", "suspended"],
    }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.key] }),
    unique("event_module_scope").on(
      table.eventId,
      table.key,
      table.organizationId,
    ),
    foreignKey({
      name: "event_module_event_scope",
      columns: [table.eventId, table.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    check(
      "event_module_key",
      sql`${table.key} in ('website','gallery','sponsors','forms','registration','portal','prizes')`,
    ),
    check(
      "event_module_state",
      sql`${table.state} in ('enabled','disabled','suspended')`,
    ),
  ],
);

// Retain the original table and manager rows; extend grants with scoped editors.
// The unique manager remains responsible. All requests require approved membership.
export const eventManager = mysqlTable(
  "event_manager",
  {
    eventId: uuid("event_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    userId: identifier("user_id").notNull(),
    role: varchar("role", {
      length: 32,
      enum: ["manager", "editor", "registration-manager"],
    })
      .notNull()
      .default("manager"),
    managerEventId: uuid("manager_event_id").generatedAlwaysAs(
      sql`case when \`role\` = 'manager' then \`event_id\` end`,
      { mode: "stored" },
    ),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.userId] }),
    uniqueIndex("event_responsible_manager").on(table.managerEventId),
    check(
      "event_assignment_role",
      sql`${table.role} in ('manager','editor','registration-manager')`,
    ),
    foreignKey({
      name: "event_manager_event_scope",
      columns: [table.eventId, table.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "event_manager_membership_scope",
      columns: [table.organizationId, table.userId],
      foreignColumns: [membership.organizationId, membership.userId],
    }),
    index("event_manager_user").on(table.organizationId, table.userId),
  ],
);
