import { randomBytes } from "node:crypto";
import {
  MARIADB_COLLATION,
  assertSupportedMariaDb,
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";

/*
 * MariaDB capability probe for a cPanel-style account. It uses one uniquely named
 * synthetic table, proves the migrator can create guard triggers and generated
 * unique keys, proves the runtime account is restricted, then drops the table.
 */

async function open(options) {
  const { default: mysql } = await import("mysql2/promise");
  const connection = await mysql.createConnection(options);
  try {
    await configureMariaDbSession(connection);
    return connection;
  } catch (error) {
    connection.destroy();
    throw error;
  }
}

const value = async (connection, sql) => Object.values((await connection.query(sql))[0][0] ?? {})[0];
function errorCode(error) {
  if (Number.isInteger(error?.errno)) return String(error.errno);
  return /^[A-Z0-9_]+$/u.test(error?.code ?? "") ? error.code : "unknown error";
}

const outcome = async (operation) => {
  try { await operation(); return null; } catch (error) { return errorCode(error); }
};
const detail = (result) => result === null ? "allowed" : `failed (${result})`;

async function server(record, migrator, table) {
  const version = String(await value(migrator, "SELECT VERSION()"));
  try {
    assertSupportedMariaDb(version);
    record("mariadb:version", "pass", version);
  } catch (error) {
    record("mariadb:version", "fail", error.message);
  }
  const [[settings]] = await migrator.query(`SELECT @@default_storage_engine AS engine,
    @@character_set_server AS charset, @@collation_server AS collation, @@system_time_zone AS systemZone,
    @@global.sql_mode AS sqlMode, @@log_bin AS binlog, @@binlog_format AS binlogFormat,
    @@log_bin_trust_function_creators AS trustCreators, @@max_connections AS maxConnections,
    @@max_user_connections AS maxUserConnections, @@max_allowed_packet AS maxPacket,
    @@innodb_lock_wait_timeout AS lockWait, @@wait_timeout AS waitTimeout`);
  record("mariadb:engine", String(settings.engine).toLowerCase() === "innodb" ? "pass" : "fail", `default engine ${settings.engine}`);
  record("mariadb:defaults", "info", `server ${settings.charset}/${settings.collation}, system zone ${settings.systemZone}, sql_mode ${settings.sqlMode || "(empty)"}`);
  record("mariadb:binlog", Number(settings.binlog) && settings.binlogFormat === "STATEMENT" ? "fail" : "info",
    `log_bin=${settings.binlog}, format=${settings.binlogFormat}, trust_function_creators=${settings.trustCreators}`);
  record("mariadb:limits", "info", `max_connections=${settings.maxConnections}, max_user_connections=${settings.maxUserConnections}, max_allowed_packet=${settings.maxPacket}, lock_wait=${settings.lockWait}s, wait_timeout=${settings.waitTimeout}s`);
  const [locks] = await migrator.query("SELECT GET_LOCK(?, 5) AS acquired", [table]);
  const lock = Number(locks[0].acquired);
  if (lock === 1) await migrator.query("SELECT RELEASE_LOCK(?)", [table]);
  record("mariadb:named-lock", lock === 1 ? "pass" : "fail", "GET_LOCK on a dedicated connection");
}

async function synthetic(record, migrator, runtime, table, created) {
  const create = await outcome(() => migrator.query(`CREATE TABLE \`${table}\` (
    id varchar(36) NOT NULL PRIMARY KEY, owner varchar(36) NOT NULL, state varchar(16) NOT NULL,
    active_owner varchar(36) AS (IF(state = 'active', owner, NULL)) PERSISTENT,
    UNIQUE KEY ${table}_active (active_owner)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=${MARIADB_COLLATION}`));
  record("migrator:create-table", create === null ? "pass" : "fail", `create table with generated unique key: ${detail(create)}`);
  if (create !== null) return;
  created();
  const trigger = await outcome(() => migrator.query(`CREATE TRIGGER \`${table}_guard\` BEFORE UPDATE ON \`${table}\` FOR EACH ROW
    BEGIN
      IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
        SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
      END IF;
    END`));
  record("migrator:create-trigger", trigger === null ? "pass" : "fail", `guard trigger: ${detail(trigger)}`);
  await migrator.query(`INSERT INTO \`${table}\` (id, owner, state) VALUES ('a', 'o', 'active'), ('b', 'o', 'closed')`);
  const duplicate = await outcome(() => migrator.query(`INSERT INTO \`${table}\` (id, owner, state) VALUES ('c', 'o', 'active')`));
  record("mariadb:conditional-unique", duplicate === "1062" ? "pass" : "fail", `second active row for one owner: ${detail(duplicate)}`);
  if (!runtime) return record("runtime", "info", "set PROBE_RUNTIME_URL to test the restricted runtime account");
  const grants = (await runtime.query("SHOW GRANTS FOR CURRENT_USER()"))[0].map((row) => Object.values(row)[0]);
  const database = String(await value(runtime, "SELECT DATABASE()"));
  const allowed = new Set(["SELECT", "INSERT", "UPDATE", "DELETE"]);
  const missing = new Set(allowed);
  const broad = grants.some((grant) => {
    if (/\bWITH GRANT OPTION\b/u.test(grant)) return true;
    if (/^GRANT USAGE ON \*\.\* TO /u.test(grant)) return false;
    // cPanel grants on `cpuser\_db`: an escaped underscore matches only itself.
    const match = /^GRANT ([A-Z, ]+) ON `((?:[A-Za-z0-9]|\\?_)+)`\.\* TO /u.exec(grant);
    if (!match || match[2].replaceAll("\\_", "_") !== database) return true;
    const privileges = match[1].split(/,\s*/u);
    for (const privilege of privileges) missing.delete(privilege);
    return privileges.some((privilege) => !allowed.has(privilege));
  });
  record("runtime:grants", broad || missing.size ? "fail" : "pass", broad
    ? "runtime account holds grants beyond data access on this database"
    : missing.size ? `runtime account lacks ${[...missing].join(", ")}` : "runtime account holds data privileges only");
  const insert = await outcome(() => runtime.query(`INSERT INTO \`${table}\` (id, owner, state) VALUES ('d', 'p', 'closed')`));
  const update = await outcome(() => runtime.query(`UPDATE \`${table}\` SET state = 'closed' WHERE id = 'a'`));
  const ddl = await outcome(() => runtime.query(`ALTER TABLE \`${table}\` ADD COLUMN intruder int`));
  const drop = await outcome(() => runtime.query(`DROP TABLE \`${table}\``));
  record("runtime:writes", insert === null ? "pass" : "fail", `ordinary insert: ${detail(insert)}`);
  record("runtime:protected", trigger === null && update === "1142" ? "pass" : "fail", `protected update: ${detail(update)}`);
  record("runtime:schema", ddl === "1142" && drop === "1142" ? "pass" : "fail", `alter: ${detail(ddl)}; drop: ${detail(drop)}`);
  const transaction = await outcome(async () => {
    await runtime.beginTransaction();
    try {
      const [result] = await runtime.query(`DELETE FROM \`${table}\` WHERE id = 'd'`);
      if (result.affectedRows !== 1) throw new Error("Expected one probe row.");
      await runtime.commit();
    } catch (error) {
      await runtime.rollback();
      throw error;
    }
  });
  record("runtime:read-committed", transaction === null ? "pass" : "fail", `read-committed write transaction: ${detail(transaction)}`);
}

/**
 * @param {(id: string, status: string, detail: string) => void} record
 * @param {{ migratorUrl?: string, runtimeUrl?: string }} [targets] the release
 *   installer passes the entered accounts; the probe command reads PROBE_* variables.
 */
export async function probeDatabase(record, targets = {
  migratorUrl: process.env.PROBE_MIGRATOR_URL,
  runtimeUrl: process.env.PROBE_RUNTIME_URL,
}) {
  const { migratorUrl, runtimeUrl } = targets;
  if (!migratorUrl) return record("mariadb", "info", "set PROBE_MIGRATOR_URL (and PROBE_RUNTIME_URL) to test MariaDB");
  const table = `rotapress_probe_${randomBytes(4).toString("hex")}`;
  let migrator;
  let runtime;
  let created = false;
  try {
    const migratorTarget = mariaDbConnectionOptions(migratorUrl);
    const runtimeTarget = runtimeUrl ? mariaDbConnectionOptions(runtimeUrl) : null;
    if (runtimeTarget && (runtimeTarget.host !== migratorTarget.host || runtimeTarget.port !== migratorTarget.port ||
        runtimeTarget.database !== migratorTarget.database || runtimeTarget.user === migratorTarget.user)) {
      record("mariadb:target", "fail", "use two distinct accounts for the same synthetic database and server");
      return;
    }
    migrator = await open(migratorTarget);
    if (runtimeTarget) runtime = await open(runtimeTarget);
    await server(record, migrator, table);
    await synthetic(record, migrator, runtime, table, () => { created = true; });
  } catch (error) {
    record("mariadb:connection", "fail", `MariaDB probe stopped (${errorCode(error)})`);
  } finally {
    if (created && migrator) {
      const cleanup = await outcome(() => migrator.query(`DROP TABLE IF EXISTS \`${table}\``));
      record("mariadb:cleanup", cleanup === null ? "pass" : "fail", cleanup === null
        ? "synthetic table removed" : `remove synthetic table ${table}: ${detail(cleanup)}`);
    }
    await Promise.all([migrator?.end(), runtime?.end()].map((closing) => closing?.catch(() => undefined)));
  }
}
