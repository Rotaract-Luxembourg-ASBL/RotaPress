import {
  bigint,
  boolean,
  index,
  int,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { freeText, identifier, instant, recordedAt } from "./columns";

/*
 * Better Auth 1.7.7 core schema for MariaDB, mirroring db/schema/auth.ts.
 * Indexed text uses bounded VARCHAR; the PostgreSQL schema remains authoritative
 * for field meaning. OAuth provider tables live in ./oauth.ts.
 */

// Better Auth API-key plugin 1.7.7. Tokens are hashed by the library.
export const apikey = mysqlTable(
  "apikey",
  {
    id: identifier("id").primaryKey(),
    configId: identifier("config_id").notNull().default("default"),
    name: freeText("name"),
    start: freeText("start"),
    referenceId: identifier("reference_id").notNull(),
    prefix: freeText("prefix"),
    key: identifier("key").notNull().unique(),
    refillInterval: int("refill_interval"),
    refillAmount: int("refill_amount"),
    lastRefillAt: instant("last_refill_at"),
    enabled: boolean("enabled").default(true),
    rateLimitEnabled: boolean("rate_limit_enabled").default(true),
    rateLimitTimeWindow: int("rate_limit_time_window").default(60000),
    rateLimitMax: int("rate_limit_max").default(120),
    requestCount: int("request_count").default(0),
    remaining: int("remaining"),
    lastRequest: instant("last_request"),
    expiresAt: instant("expires_at"),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
    permissions: freeText("permissions"),
    metadata: freeText("metadata"),
  },
  (table) => [
    index("apikey_reference_idx").on(table.referenceId),
    index("apikey_config_idx").on(table.configId),
  ],
);

export const user = mysqlTable("user", {
  id: identifier("id").primaryKey(),
  name: text("name").notNull(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: recordedAt("created_at"),
  updatedAt: recordedAt("updated_at"),
});

export const session = mysqlTable(
  "session",
  {
    id: identifier("id").primaryKey(),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: identifier("token").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
    // Set only in a server-side library session creation hook, never by client input.
    authMethod: varchar("auth_method", { length: 32 })
      .notNull()
      .default("unknown"),
    authProviderVersion: text("auth_provider_version"),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = mysqlTable(
  "account",
  {
    id: identifier("id").primaryKey(),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: identifier("account_id").notNull(),
    providerId: identifier("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    idToken: text("id_token"),
    password: text("password"),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (t) => [
    index("account_user_idx").on(t.userId),
    uniqueIndex("account_provider_identity_idx").on(t.providerId, t.accountId),
  ],
);

export const verification = mysqlTable(
  "verification",
  {
    id: identifier("id").primaryKey(),
    identifier: identifier("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: recordedAt("created_at"),
    updatedAt: recordedAt("updated_at"),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const rateLimit = mysqlTable(
  "rate_limit",
  {
    id: identifier("id").primaryKey(),
    key: identifier("key").notNull().unique(),
    count: int("count").notNull(),
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  // Better Auth deletes rows older than its longest window by last_request.
  (t) => [index("rate_limit_last_request_idx").on(t.lastRequest)],
);
