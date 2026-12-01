import { sql } from "drizzle-orm";
import {
  check,
  index,
  int,
  mysqlTable,
  smallint,
  text,
  unique,
  varchar,
} from "drizzle-orm/mysql-core";
import { membershipRoles, membershipStatuses } from "../../shared/membership";
import { user } from "./auth";

export {
  membershipRoles,
  membershipStatuses,
  type MembershipRole,
  type MembershipStatus,
} from "../../shared/membership";
import {
  emptyJsonObject,
  identifier,
  instant,
  json,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

/*
 * Installation, organization, membership and audit tables for MariaDB, mirroring
 * db/schema/club.ts. The PostgreSQL `club` schema maps to the selected database.
 */

export const organization = mysqlTable(
  "organization",
  {
    id: uuidKey(),
    singleton: smallint("singleton").notNull().default(1).unique(),
    name: text("name").notNull(),
    tagline: text("tagline").notNull().default(""),
    description: text("description").notNull().default(""),
    profile: json("profile").notNull().default(emptyJsonObject),
    staffLogin: json("staff_login").notNull().default(emptyJsonObject),
    locale: varchar("locale", { length: 35 }).notNull().default("en"),
    timezone: varchar("timezone", { length: 80 })
      .notNull()
      .default("Europe/Luxembourg"),
    accentColor: varchar("accent_color", { length: 32 })
      .notNull()
      .default("#25636b"),
    staffAuthPolicy: varchar("staff_auth_policy", {
      length: 32,
      enum: ["email-or-google", "google"],
    })
      .notNull()
      .default("email-or-google"),
    // Hours a sign-in may make sensitive changes, 0 for never; see recent_authentication.ts.
    recentSignInHours: smallint("recent_sign_in_hours").notNull().default(12),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    check("organization_singleton", sql`${table.singleton} = 1`),
    check(
      "organization_staff_auth_policy",
      sql`${table.staffAuthPolicy} in ('email-or-google', 'google')`,
    ),
    check(
      "organization_recent_sign_in_hours",
      sql`${table.recentSignInHours} in (0, 12, 24, 168)`,
    ),
  ],
);

export const installation = mysqlTable(
  "installation",
  {
    id: smallint("id").primaryKey().default(1),
    claimHash: text("claim_hash"),
    nominatedEmail: text("nominated_email").notNull(),
    claimExpiresAt: instant("claim_expires_at"),
    organizationId: uuid("organization_id").references(() => organization.id),
    completedAt: instant("completed_at"),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    check("installation_singleton", sql`${table.id} = 1`),
    check(
      "installation_completion",
      sql`(
    ${table.completedAt} is null and ${table.organizationId} is null
  ) or (
    ${table.completedAt} is not null and ${table.organizationId} is not null
    and ${table.claimHash} is null and ${table.claimExpiresAt} is null
  )`,
    ),
  ],
);

export const membership = mysqlTable(
  "membership",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id),
    role: varchar("role", { length: 32, enum: membershipRoles })
      .notNull()
      .default("member"),
    status: varchar("status", { length: 32, enum: membershipStatuses })
      .notNull()
      .default("pending"),
    version: int("version").notNull().default(1),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (table) => [
    unique("membership_organization_user").on(
      table.organizationId,
      table.userId,
    ),
    index("membership_organization_status").on(
      table.organizationId,
      table.status,
    ),
    check(
      "membership_role",
      sql`${table.role} in ('owner', 'administrator', 'editor', 'member')`,
    ),
    check(
      "membership_status",
      sql`${table.status} in ('pending', 'approved', 'suspended', 'rejected', 'former')`,
    ),
    check("membership_version", sql`${table.version} > 0`),
    check(
      "membership_pending_role",
      sql`${table.status} != 'pending' or ${table.role} = 'member'`,
    ),
  ],
);

export const auditEntry = mysqlTable(
  "audit_entry",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    actorUserId: identifier("actor_user_id").references(() => user.id),
    action: text("action").notNull(),
    targetId: text("target_id"),
    createdAt: recordedAt("created_at"),
  },
  (table) => [
    index("audit_entry_organization_created").on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);

export const ownerRecovery = mysqlTable(
  "owner_recovery",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id),
    nominatedEmail: text("nominated_email").notNull(),
    claimHash: identifier("claim_hash").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    usedAt: instant("used_at"),
    createdAt: recordedAt("created_at"),
  },
  (table) => [index("owner_recovery_user").on(table.userId)],
);
