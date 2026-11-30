// Server code reaches this module through the server-only database facade
// (../client.ts); test harnesses and scripts import the engine module directly.
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { createPool, type Pool, type PoolConnection } from "mysql2";
import * as schema from "../../../../db/mariadb/schema";
import {
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../../../db/mariadb/connection.mjs";

export type MariaDbDatabase = MySql2Database<typeof schema>;
export type MariaDbTransaction = Parameters<
  Parameters<MariaDbDatabase["transaction"]>[0]
>[0];

export function configurePoolSessions(
  pool: Pool,
  initialize: (connection: PoolConnection) => Promise<void> = (connection) =>
    configureMariaDbSession(connection.promise()),
): void {
  const acquire = pool.getConnection.bind(pool);
  const initialized = new WeakSet<PoolConnection>();
  pool.getConnection = (callback) => acquire((error, connection) => {
    if (error || initialized.has(connection)) {
      callback(error, connection);
      return;
    }
    // mysql2's connection event does not await callbacks. Complete the policy
    // before checkout so a rejected SET cannot leave application queries queued.
    void initialize(connection).then(() => {
      initialized.add(connection);
      callback(null, connection);
    }, () => {
      connection.destroy();
      callback(new Error("The required MariaDB session settings could not be applied."), connection);
    });
  });
}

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
  configurePoolSessions(pool);
  return { pool, db: drizzle(pool, { schema, mode: "default" }) };
}
