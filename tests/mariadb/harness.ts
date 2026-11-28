import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import mysql, { type Connection } from "mysql2/promise";
import {
  MARIADB_SESSION_STATEMENTS,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { assertLocalMariaDb } from "../../scripts/mariadb/local.mjs";

/* Disposable local MariaDB targets only; never a developer or club database. */

export type MariaDbTargets = {
  runtime: string;
  migrator: string;
  rehearsalRuntime: string;
  rehearsalMigrator: string;
};

export async function mariaDbTargets(): Promise<MariaDbTargets> {
  const env = parseEnv(await readFile(".local/mariadb-targets.env", "utf8"));
  const pick = (key: string, database: string) => {
    const value = env[key];
    if (!value) throw new Error("Run node scripts/pnpm.mjs mariadb:prepare first.");
    assertLocalMariaDb(value, [database]);
    return value;
  };
  return {
    runtime: pick("MARIADB_TEST_DATABASE_URL", "rotapress_test"),
    migrator: pick("MARIADB_TEST_MIGRATION_DATABASE_URL", "rotapress_test"),
    rehearsalRuntime: pick("MARIADB_REHEARSAL_DATABASE_URL", "rotapress_rehearsal"),
    rehearsalMigrator: pick("MARIADB_REHEARSAL_MIGRATION_DATABASE_URL", "rotapress_rehearsal"),
  };
}

/** One connection with the same session policy as the runtime pool and migrator. */
export async function openSession(url: string): Promise<Connection> {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(url));
  for (const statement of MARIADB_SESSION_STATEMENTS) await connection.query(statement);
  return connection;
}

export async function rows<T>(
  connection: Connection,
  sql: string,
  values: unknown[] = [],
): Promise<T[]> {
  const [result] = await connection.query(sql, values);
  return result as T[];
}

/** Migrator-only reset of the foundation tables; triggers do not fire on TRUNCATE. */
export async function resetFoundation(migrator: Connection): Promise<void> {
  await migrator.query("SET FOREIGN_KEY_CHECKS = 0");
  try {
    for (const table of [
      "audit_entry", "owner_recovery", "membership", "content_generation",
      "installation", "organization", "session", "account", "verification",
      "rate_limit", "user",
    ])
      await migrator.query(`TRUNCATE TABLE \`${table}\``);
  } finally {
    await migrator.query("SET FOREIGN_KEY_CHECKS = 1");
  }
}

/** Empties the rehearsal database so migration recovery starts from nothing. */
export async function emptyDatabase(migrator: Connection): Promise<void> {
  const tables = await rows<{ name: string }>(
    migrator,
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
  );
  await migrator.query("SET FOREIGN_KEY_CHECKS = 0");
  try {
    for (const { name } of tables) await migrator.query(`DROP TABLE \`${name}\``);
  } finally {
    await migrator.query("SET FOREIGN_KEY_CHECKS = 1");
  }
}

export const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
