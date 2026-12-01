import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { getTableName, sql, type Table } from "drizzle-orm";
import {
  createDatabase,
  databaseEngine,
  rawRows,
  type Database,
} from "@engine";
import { user } from "@schema/auth";
import {
  auditEntry,
  installation,
  membership,
  organization,
} from "@schema/club";

/*
 * Engine-neutral harness for the critical suite. tests/config/vitest.config.mts runs it on
 * PostgreSQL and tests/config/vitest.mariadb.config.mts on MariaDB; both target only the local
 * disposable rotapress_test database, through a restricted runtime account and a
 * separate migrator account for privileged fixtures.
 */

export const testEngine = databaseEngine;

function requireTestDatabase(connection: string | undefined): string {
  if (!connection)
    throw new Error("Prepare the local test database first (setup or mariadb:prepare).");
  const target = new URL(connection);
  if (
    !["127.0.0.1", "localhost"].includes(target.hostname) ||
    target.pathname !== "/rotapress_test"
  )
    throw new Error(
      "Critical checks require the explicit disposable local rotapress_test database.",
    );
  return connection;
}

/** Runtime and migrator connection URLs for the build's engine. */
export async function testDatabaseUrls() {
  if (databaseEngine === "mariadb") {
    const env = parseEnv(await readFile(".local/mariadb-targets.env", "utf8"));
    return {
      runtime: requireTestDatabase(env.MARIADB_TEST_DATABASE_URL),
      migrator: requireTestDatabase(env.MARIADB_TEST_MIGRATION_DATABASE_URL),
    };
  }
  const env = parseEnv(await readFile(".local/test.env", "utf8"));
  return {
    runtime: requireTestDatabase(env.DATABASE_URL),
    migrator: requireTestDatabase(env.TEST_MIGRATION_DATABASE_URL),
  };
}

/** Environment for runtimeConfiguration() against the test database. */
export async function testRuntimeEnvironment(): Promise<Record<string, string>> {
  const { runtime } = await testDatabaseUrls();
  const base = parseEnv(await readFile(".local/test.env", "utf8")) as Record<string, string>;
  return { ...base, DATABASE_ENGINE: databaseEngine, DATABASE_URL: runtime };
}

export type TestDatabases = {
  /** Restricted runtime account, as the web application uses. */
  db: Database;
  /** Migrator account for privileged fixtures and cleanup only. */
  migrator: Database;
  close(): Promise<void>;
};

export async function openTestDatabases(): Promise<TestDatabases> {
  const urls = await testDatabaseUrls();
  const runtime = createDatabase(urls.runtime, 5);
  const migrator = createDatabase(urls.migrator, 2);
  return {
    db: runtime.db,
    migrator: migrator.db,
    close: async () => {
      await Promise.all([runtime.close(), migrator.close()]);
    },
  };
}

/** The installed-club tables each suite clears before a test. */
export const clubTables: Table[] = [
  installation,
  organization,
  membership,
  auditEntry,
  user,
];

/**
 * Empties `tables` and every table that references them, as PostgreSQL's
 * TRUNCATE ... CASCADE. MariaDB has no cascading TRUNCATE, so the referencing
 * closure is truncated on one connection with foreign key checks briefly off.
 */
export async function truncateCascade(migrator: Database, tables: Table[] = clubTables) {
  if (databaseEngine === "postgresql") {
    await migrator.execute(
      sql`truncate ${sql.join(tables.map((table) => sql`${table}`), sql`, `)} cascade`,
    );
    return;
  }
  await migrator.transaction(async (tx) => {
    const references = await rawRows<{ source: string; target: string }>(
      tx,
      sql`select distinct table_name as source, referenced_table_name as target
        from information_schema.key_column_usage
        where table_schema = database() and referenced_table_schema = database()`,
    );
    const closure = new Set(tables.map((table) => getTableName(table)));
    for (let grown = true; grown; ) {
      grown = false;
      for (const { source, target } of references)
        if (closure.has(target) && !closure.has(source)) {
          closure.add(source);
          grown = true;
        }
    }
    await tx.execute(sql`set foreign_key_checks = 0`);
    try {
      for (const name of closure) await tx.execute(sql`truncate table ${sql.identifier(name)}`);
    } finally {
      await tx.execute(sql`set foreign_key_checks = 1`);
    }
  });
}

/**
 * The value that stores a JSON *string* (not an object) in a Better Auth JSON column:
 * PostgreSQL jsonb serializes the JavaScript string itself, while the MariaDB column
 * stores already-serialized text as given (see db/mariadb/schema/columns.ts).
 */
export const jsonStringValue = (text: string): string =>
  databaseEngine === "postgresql" ? text : JSON.stringify(text);

/** Whether the connected account may TRUNCATE `table` (MariaDB requires DROP for it). */
export async function hasTruncatePrivilege(db: Database, table: Table): Promise<boolean> {
  const name = getTableName(table);
  if (databaseEngine === "postgresql") {
    const [row] = await rawRows<{ allowed: boolean }>(
      db,
      sql`select has_table_privilege(current_user, ${`club.${name}`}, 'TRUNCATE') as allowed`,
    );
    return row?.allowed === true;
  }
  const grantee = sql`concat('''', substring_index(current_user(), '@', 1), '''@''', substring_index(current_user(), '@', -1), '''')`;
  const [row] = await rawRows<{ allowed: number }>(
    db,
    sql`select (exists (select 1 from information_schema.user_privileges
        where grantee = ${grantee} and privilege_type in ('DROP', 'ALL PRIVILEGES'))
      or exists (select 1 from information_schema.schema_privileges
        where grantee = ${grantee} and table_schema = database() and privilege_type = 'DROP')
      or exists (select 1 from information_schema.table_privileges
        where grantee = ${grantee} and table_schema = database() and table_name = ${name}
          and privilege_type = 'DROP')) as allowed`,
  );
  return Number(row?.allowed) === 1;
}

/** The driver error behind Drizzle's query wrapper. */
export function driverError(error: unknown): { code?: unknown; errno?: unknown } | null {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (typeof candidate.errno === "number" || (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/u.test(candidate.code)))
      return candidate;
    current = candidate.cause;
  }
  return null;
}

const violation =
  (postgres: string, mariadb: number[]) =>
  (error: unknown): boolean => {
    const cause = driverError(error);
    return databaseEngine === "postgresql"
      ? cause?.code === postgres
      : typeof cause?.errno === "number" && mariadb.includes(cause.errno);
  };

/**
 * Whether the database refused an operation for lack of privilege: PostgreSQL
 * revokes (42501), MariaDB guard triggers and missing grants (1142 and 1143).
 */
export const isPrivilegeDenial = violation("42501", [1142, 1143]);
/** A foreign key violation (PostgreSQL 23503; MariaDB 1451, 1452, 1216 and 1217). */
export const isForeignKeyViolation = violation("23503", [1451, 1452, 1216, 1217]);
/** A unique key violation (PostgreSQL 23505; MariaDB 1062). */
export const isUniqueViolation = violation("23505", [1062]);
/** A check constraint violation (PostgreSQL 23514; MariaDB 4025, also signalled by triggers). */
export const isCheckViolation = violation("23514", [4025]);
