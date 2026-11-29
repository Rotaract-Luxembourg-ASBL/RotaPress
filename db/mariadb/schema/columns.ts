import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { customType, datetime, varchar } from "drizzle-orm/mysql-core";

/*
 * MariaDB value conventions shared by every MariaDB schema module.
 *
 * - Text is stored in utf8mb4 with the exact `utf8mb4_nopad_bin` database collation,
 *   so tokens, emails and slugs compare like PostgreSQL text: case, accent and
 *   trailing-space sensitive. The migration runner sets and verifies that collation.
 * - PostgreSQL `timestamptz` becomes DATETIME(3) holding UTC. Every RotaPress
 *   connection sets `time_zone = '+00:00'`; application inserts supply UTC values.
 *   DATETIME avoids the 2038 limit of MariaDB 11.4 TIMESTAMP.
 * - PostgreSQL `uuid` becomes VARCHAR(36) with random v4 values generated in Node.
 * - PostgreSQL `jsonb` becomes MariaDB JSON (LONGTEXT with JSON_VALID), parsed on read.
 */

export const instant = (name: string) =>
  datetime(name, { mode: "date", fsp: 3 });

/**
 * Creation instants default to the database clock (CURRENT_TIMESTAMP(3) in the UTC
 * session), like PostgreSQL's now(): queued work, reviews and feature disables are
 * then ordered by one clock even when the application server's clock drifts.
 */
export const recordedAt = (name: string) =>
  instant(name).notNull().default(sql`CURRENT_TIMESTAMP(3)`);

export const uuid = (name: string) => varchar(name, { length: 36 });

export const uuidKey = (name = "id") =>
  uuid(name)
    .primaryKey()
    .$defaultFn(() => randomUUID());

/** Better Auth identifiers and other opaque keys that participate in indexes. */
export const identifier = (name: string) => varchar(name, { length: 255 });

/** MariaDB returns JSON columns as text through mysql2; parse them for jsonb parity. */
export const json = customType<{ data: unknown; driverData: string }>({
  dataType: () => "json",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => (typeof value === "string" ? JSON.parse(value) : value),
});

export const emptyJsonObject = sql`('{}')`;
export const emptyJsonArray = sql`('[]')`;

/*
 * Better Auth's MySQL adapter serializes JSON and string[] fields itself and parses
 * them again only when they come back as strings. This JSON column passes its
 * already-serialized text through on write and parses on read, so Better Auth and
 * application reads both see the same values as PostgreSQL jsonb and text[].
 */
export const authJson = customType<{ data: unknown; driverData: string }>({
  dataType: () => "json",
  toDriver: (value) => (typeof value === "string" ? value : JSON.stringify(value)),
  fromDriver: (value) => (typeof value === "string" ? JSON.parse(value) : value),
});

/** Status, kind and role values: a bounded VARCHAR keeps them indexable. */
export const code = (name: string, length = 32) => varchar(name, { length });

/** PostgreSQL text is unbounded; unindexed free-form text keeps that capacity. */
export { longtext as freeText } from "drizzle-orm/mysql-core";
