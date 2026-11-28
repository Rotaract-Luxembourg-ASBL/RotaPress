import { randomBytes } from "node:crypto";
import {
  MARIADB_COLLATION,
  MARIADB_SESSION_STATEMENTS,
  assertSupportedMariaDb,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";

/*
 * MariaDB capability probe for a cPanel-style account. It uses one uniquely named
 * synthetic table, proves the migrator can create guard triggers and generated
 * unique keys, proves the runtime account is restricted, then drops the table.
 */

async function open(url) {
  const { default: mysql } = await import("mysql2/promise");
  const connection = await mysql.createConnection(mariaDbConnectionOptions(url));
  for (const statement of MARIADB_SESSION_STATEMENTS) await connection.query(statement);
  return connection;
}

const value = async (connection, sql) => Object.values((await connection.query(sql))[0][0] ?? {})[0];
const outcome = async (operation) => {
  try { await operation(); return "allowed"; } catch (error) { return `denied (${error.errno ?? error.code})`; }
};

async function server(record, migrator) {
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
  const lock = Number(await value(migrator, "SELECT GET_LOCK('rotapress_probe', 5)"));
  await migrator.query("SELECT RELEASE_LOCK('rotapress_probe')");
  record("mariadb:named-lock", lock === 1 ? "pass" : "fail", "GET_LOCK on a dedicated connection");
}

async function synthetic(record, migrator, runtime, table) {
  const create = await outcome(() => migrator.query(`CREATE TABLE \`${table}\` (
    id varchar(36) NOT NULL PRIMARY KEY, owner varchar(36) NOT NULL, state varchar(16) NOT NULL,
    active_owner varchar(36) AS (IF(state = 'active', owner, NULL)) PERSISTENT,
    UNIQUE KEY ${table}_active (active_owner)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=${MARIADB_COLLATION}`));
  record("migrator:create-table", create === "allowed" ? "pass" : "fail", `create table with generated unique key: ${create}`);
  if (create !== "allowed") return;
  const trigger = await outcome(() => migrator.query(`CREATE TRIGGER \`${table}_guard\` BEFORE UPDATE ON \`${table}\` FOR EACH ROW
    BEGIN
      IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
        SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
      END IF;
    END`));
  record("migrator:create-trigger", trigger === "allowed" ? "pass" : "fail", `guard trigger: ${trigger}`);
  await migrator.query(`INSERT INTO \`${table}\` (id, owner, state) VALUES ('a', 'o', 'active'), ('b', 'o', 'closed')`);
  const duplicate = await outcome(() => migrator.query(`INSERT INTO \`${table}\` (id, owner, state) VALUES ('c', 'o', 'active')`));
  record("mariadb:conditional-unique", duplicate.startsWith("denied") ? "pass" : "fail", `second active row for one owner: ${duplicate}`);
  if (!runtime) return record("runtime", "info", "set PROBE_RUNTIME_URL to test the restricted runtime account");
  const grants = (await runtime.query("SHOW GRANTS FOR CURRENT_USER()"))[0].map((row) => Object.values(row)[0]);
  const broad = grants.some((grant) => /ALL PRIVILEGES|\b(CREATE|ALTER|DROP|INDEX|TRIGGER|REFERENCES|SUPER|GRANT OPTION)\b/u.test(grant.replace(/^GRANT USAGE.*$/u, "")));
  record("runtime:grants", broad ? "fail" : "pass", broad ? "runtime account has schema-changing privileges" : "runtime account holds data privileges only");
  const insert = await outcome(() => runtime.query(`INSERT INTO \`${table}\` (id, owner, state) VALUES ('d', 'p', 'closed')`));
  const update = await outcome(() => runtime.query(`UPDATE \`${table}\` SET state = 'closed' WHERE id = 'a'`));
  const ddl = await outcome(() => runtime.query(`ALTER TABLE \`${table}\` ADD COLUMN intruder int`));
  const drop = await outcome(() => runtime.query(`DROP TABLE \`${table}\``));
  record("runtime:writes", insert === "allowed" ? "pass" : "fail", `ordinary insert: ${insert}`);
  record("runtime:protected", update.startsWith("denied") ? "pass" : "fail", `update blocked by guard: ${update}`);
  record("runtime:schema", ddl.startsWith("denied") && drop.startsWith("denied") ? "pass" : "fail", `alter: ${ddl}; drop: ${drop}`);
  const transaction = await outcome(async () => {
    await runtime.beginTransaction();
    await runtime.query(`DELETE FROM \`${table}\` WHERE id = 'd'`);
    await runtime.commit();
  });
  record("runtime:read-committed", transaction === "allowed" ? "pass" : "fail", `read-committed write transaction: ${transaction}`);
}

/** @param {(id: string, status: string, detail: string) => void} record */
export async function probeDatabase(record) {
  const migratorUrl = process.env.PROBE_MIGRATOR_URL;
  if (!migratorUrl) return record("mariadb", "info", "set PROBE_MIGRATOR_URL (and PROBE_RUNTIME_URL) to test MariaDB");
  const table = `rotapress_probe_${randomBytes(4).toString("hex")}`;
  let migrator;
  let runtime;
  try {
    migrator = await open(migratorUrl);
    if (process.env.PROBE_RUNTIME_URL) runtime = await open(process.env.PROBE_RUNTIME_URL);
    await server(record, migrator);
    await synthetic(record, migrator, runtime, table);
  } catch (error) {
    record("mariadb:connection", "fail", `MariaDB probe stopped (${error?.errno ?? error?.code ?? "unknown error"})`);
  } finally {
    if (migrator) await migrator.query(`DROP TABLE IF EXISTS \`${table}\``).catch(() => undefined);
    await Promise.all([migrator?.end(), runtime?.end()].map((closing) => closing?.catch(() => undefined)));
  }
}
