import { resolve } from "node:path";
import { docker, local, root } from "../local_common.mjs";

/*
 * Local MariaDB targets. Like cPanel, accounts receive database-level grants only:
 * the migrator gets every privilege on its databases, the runtime gets data access.
 */

export const mariaDbPort = 53306;
export const mariaDbSecretsPath = resolve(local, "mariadb.env");
export const mariaDbServicesPath = resolve(local, "mariadb-services.env");
export const mariaDbDatabases = Object.freeze([
  "rotapress",
  "rotapress_test",
  "rotapress_rehearsal",
]);
export const migratedMariaDbDatabases = Object.freeze(["rotapress", "rotapress_test"]);
export const runtimeGrants = "SELECT, INSERT, UPDATE, DELETE";

export function localMariaDbUrl(user, password, database) {
  return `mariadb://${user}:${encodeURIComponent(password)}@127.0.0.1:${mariaDbPort}/${database}`;
}

export function assertLocalMariaDb(connection, allowed = mariaDbDatabases) {
  const url = new URL(connection);
  if (
    url.protocol !== "mariadb:" ||
    url.hostname !== "127.0.0.1" ||
    url.port !== String(mariaDbPort) ||
    !allowed.includes(url.pathname.slice(1))
  )
    throw new Error(
      "Refusing database target: only the dedicated local RotaPress MariaDB databases are allowed.",
    );
  return url;
}

export function mariaDbCompose(args) {
  return docker([
    "compose",
    "--project-name", "rotapress-local",
    "--file", resolve(root, "compose.yaml"),
    "--file", resolve(root, "deploy", "compose.mariadb.yaml"),
    "--env-file", resolve(local, "services.env"),
    "--env-file", mariaDbServicesPath,
    "--profile", "mariadb",
    ...args,
  ]);
}

export function redactMariaDb(error) {
  if (error instanceof Error && !("code" in error))
    return error.message.replace(/(?:mariadb|mysql):\/\/\S+/gu, "[database connection redacted]");
  // Server messages can quote row values; report only stable error identifiers.
  const code = error && typeof error === "object" && "code" in error ? error.code : "unknown error";
  const errno = error && typeof error === "object" && "errno" in error ? ` ${error.errno}` : "";
  return `MariaDB operation failed (${code}${errno}).`;
}
