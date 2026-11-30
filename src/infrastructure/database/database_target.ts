import { mariaDbAccountPrefix } from "../../../db/mariadb/connection.mjs";

/*
 * Each installation selects one database engine in validated server configuration.
 * PostgreSQL 17 is the default; MariaDB 11.4 is the opt-in engine for hosts such as
 * cPanel. Engines are not switched at runtime: moving a club between engines is a
 * reviewed data transfer, not a setting.
 */

export const databaseEngines = ["postgresql", "mariadb"] as const;
export type DatabaseEngine = (typeof databaseEngines)[number];

export type DatabaseTarget = {
  engine: DatabaseEngine;
  /** Database name without a hosting-account prefix, for example `rotapress`. */
  database: string;
  loopback: boolean;
};

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const runtimeAccountError = "Use the restricted RotaPress runtime database account.";

/**
 * Validates the runtime database URL for the selected engine. cPanel-style hosts
 * prefix both account and database names with the hosting account name
 * (`cpuser_rotapress_app`, `cpuser_rotapress`); the prefixes must agree.
 */
export function databaseTarget(
  engine: DatabaseEngine,
  connection: string,
): DatabaseTarget {
  const url = new URL(connection);
  const loopback = loopbackHosts.has(url.hostname);
  if (engine === "postgresql") {
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      url.username !== "rotapress_app"
    )
      throw new Error(runtimeAccountError);
    return { engine, database: url.pathname.slice(1), loopback };
  }
  if (url.protocol !== "mariadb:")
    throw new Error("Use a mariadb:// database URL for the MariaDB engine.");
  if (url.search || url.hash)
    throw new Error("MariaDB database URLs must not contain query parameters.");
  const prefix = mariaDbAccountPrefix(decodeURIComponent(url.username), "app");
  if (prefix === null) throw new Error(runtimeAccountError);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!database.startsWith(prefix))
    throw new Error(
      "The MariaDB database and runtime account must share the hosting prefix.",
    );
  return { engine, database: database.slice(prefix.length), loopback };
}
