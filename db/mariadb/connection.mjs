/*
 * Shared MariaDB connection policy for the runtime pool, the migrator and host probes.
 * Shared hosts keep their own server defaults, so every RotaPress connection sets
 * UTC, the exact utf8mb4 collation, strict SQL mode and PostgreSQL-like isolation.
 * Snapshot isolation makes a REPEATABLE READ transaction fail (error 1020) instead of
 * overwriting a row changed after its snapshot, as PostgreSQL does; MariaDB 11.4.2+.
 */

export const MARIADB_COLLATION = "utf8mb4_nopad_bin";
export const SUPPORTED_MARIADB = "11.4";

export const MARIADB_SESSION_STATEMENTS = Object.freeze([
  "SET time_zone = '+00:00'",
  `SET NAMES utf8mb4 COLLATE ${MARIADB_COLLATION}`,
  "SET SESSION sql_mode = 'ONLY_FULL_GROUP_BY,STRICT_ALL_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'",
  "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED",
  "SET SESSION innodb_snapshot_isolation = ON",
]);

/** @param {{ query: (statement: string) => Promise<unknown> }} connection */
export async function configureMariaDbSession(connection) {
  for (const statement of MARIADB_SESSION_STATEMENTS) await connection.query(statement);
}

/**
 * cPanel can require alphanumeric suffixes after the hosting account prefix.
 * @param {string} user
 * @param {"app" | "migrator"} role
 */
export function mariaDbAccountPrefix(user, role) {
  const account = /^(?:([a-z0-9]{1,16})_)?rotapress_?(app|migrator)$/u.exec(user);
  if (account?.[2] !== role) return null;
  return account[1] ? `${account[1]}_` : "";
}

/**
 * Parses a `mariadb://user:password@host:port/database` URL into mysql2 options.
 * @param {string} connection
 * @returns {{ host: string, port: number, user: string, password: string, database: string,
 *   timezone: string, connectTimeout: number, multipleStatements: boolean,
 *   supportBigNumbers: boolean, bigNumberStrings: boolean }}
 */
export function mariaDbConnectionOptions(connection) {
  const url = new URL(connection);
  if (!["mariadb:", "mysql:"].includes(url.protocol))
    throw new Error("Use a mariadb:// database URL for the MariaDB engine.");
  if (url.search || url.hash)
    throw new Error("MariaDB database URLs must not contain query parameters.");
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!/^[A-Za-z0-9_]{1,64}$/u.test(database))
    throw new Error("Use a MariaDB database name of letters, digits and underscores.");
  const user = decodeURIComponent(url.username);
  if (!user) throw new Error("The MariaDB database URL needs an account name.");
  return {
    host: url.hostname.replace(/^\[(.*)\]$/u, "$1"),
    port: url.port ? Number(url.port) : 3306,
    user,
    password: decodeURIComponent(url.password),
    database,
    timezone: "Z",
    connectTimeout: 5000,
    multipleStatements: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
  };
}

/**
 * Other MariaDB series are separate support decisions; MySQL is not MariaDB.
 * @param {string} version value of `SELECT VERSION()`
 */
export function assertSupportedMariaDb(version) {
  const match = /^(\d+)\.(\d+)\.\d+-MariaDB/u.exec(String(version));
  if (!match)
    throw new Error("RotaPress needs MariaDB for this engine; the server is not MariaDB.");
  if (`${match[1]}.${match[2]}` !== SUPPORTED_MARIADB)
    throw new Error(
      `RotaPress supports MariaDB ${SUPPORTED_MARIADB}; this server reports ${match[1]}.${match[2]}.`,
    );
  return version;
}
