import "server-only";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { createPool, type Pool } from "mysql2";
import * as schema from "../../../../db/mariadb/schema";
import {
  MARIADB_SESSION_STATEMENTS,
  mariaDbConnectionOptions,
} from "../../../../db/mariadb/connection.mjs";

export type MariaDbDatabase = MySql2Database<typeof schema>;
export type MariaDbTransaction = Parameters<
  Parameters<MariaDbDatabase["transaction"]>[0]
>[0];

/**
 * Opens the opt-in MariaDB engine. Every pooled connection applies the shared
 * session policy (UTC, exact collation, strict mode, read committed) before use;
 * a connection that cannot apply it is discarded instead of serving queries.
 */
export function createMariaDbDatabase(
  connection: string,
  connectionLimit = 10,
): { db: MariaDbDatabase; pool: Pool } {
  const pool = createPool({
    ...mariaDbConnectionOptions(connection),
    connectionLimit,
    waitForConnections: true,
    queueLimit: 0,
    idleTimeout: 30_000,
    enableKeepAlive: true,
  });
  pool.on("connection", (pooled) => {
    for (const statement of MARIADB_SESSION_STATEMENTS)
      pooled.query(statement, (error) => {
        if (error) pooled.destroy();
      });
  });
  return { pool, db: drizzle(pool, { schema, mode: "default" }) };
}
