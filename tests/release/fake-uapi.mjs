import { appendFileSync, existsSync, readFileSync } from "node:fs";
import mysql from "mysql2/promise";

/*
 * A local stand-in for cPanel's `uapi` command, for rehearsals and tests only. It
 * implements the Mysql functions the installer uses against the local MariaDB
 * container, as root, with cPanel's rules: names carry the account prefix, and
 * grants escape underscores (`cpuser\_db`). Environment:
 *   FAKE_UAPI_ROOT_URL  mysql://root:...@127.0.0.1:53306 (local container only)
 *   FAKE_UAPI_PREFIX    the account prefix, for example rptest_
 *   FAKE_UAPI_DENY      comma-separated functions to refuse, as without a feature
 *   FAKE_UAPI_DENY_FILE a file with more functions to refuse, read on every call
 *   FAKE_UAPI_LOG       a file that receives one JSON line per call, without passwords
 */

const [, , output, module, func, ...pairs] = process.argv;
const args = Object.fromEntries(
  pairs.map((pair) => {
    const index = pair.indexOf("=");
    return [pair.slice(0, index), decodeURIComponent(pair.slice(index + 1))];
  }),
);
const prefix = process.env.FAKE_UAPI_PREFIX ?? "";
const answer = (data, errors = null) => {
  process.stdout.write(`${JSON.stringify({ result: { status: errors ? 0 : 1, data, errors, messages: null } })}\n`);
};
if (process.env.FAKE_UAPI_LOG)
  appendFileSync(process.env.FAKE_UAPI_LOG, `${JSON.stringify({ func, args: { ...args, password: args.password ? "[set]" : undefined } })}\n`);

const root = new URL(process.env.FAKE_UAPI_ROOT_URL ?? "");
if (output !== "--output=json" || module !== "Mysql" || !["127.0.0.1", "localhost"].includes(root.hostname)) {
  answer(null, ["This stand-in serves only Mysql calls against the local container."]);
  process.exit(0);
}
const denied = [
  process.env.FAKE_UAPI_DENY ?? "",
  process.env.FAKE_UAPI_DENY_FILE && existsSync(process.env.FAKE_UAPI_DENY_FILE) ? readFileSync(process.env.FAKE_UAPI_DENY_FILE, "utf8") : "",
].join(",").split(/[\s,]+/u);
if (denied.includes(func)) {
  answer(null, ["You do not have the feature “mysql”."]);
  process.exit(0);
}
const connection = await mysql.createConnection({
  host: root.hostname,
  port: Number(root.port),
  user: decodeURIComponent(root.username),
  password: decodeURIComponent(root.password),
  multipleStatements: false,
});
const escaped = (database) => database.replaceAll("_", "\\_");
const owned = (name) => typeof name === "string" && name.startsWith(prefix) && /^[a-z0-9_]{1,64}$/u.test(name);
const like = `${prefix.replaceAll("_", "\\_")}%`;
const privilegeList = (text) => {
  if (text === "ALL PRIVILEGES") return "ALL PRIVILEGES";
  const list = text.split(",").map((item) => item.trim().toUpperCase());
  if (!list.length || list.some((item) => !/^[A-Z ]{3,30}$/u.test(item))) throw new Error("Invalid privileges.");
  return list.join(", ");
};

try {
  if (func === "get_restrictions") answer({ prefix, max_database_name_length: 64, max_username_length: 47 });
  else if (func === "get_server_information") {
    const [[row]] = await connection.query("SELECT VERSION() AS version");
    answer({ host: root.hostname, version: row.version });
  } else if (func === "list_databases") {
    const [schemas] = await connection.query(
      `SELECT s.SCHEMA_NAME AS name, COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) AS size
       FROM information_schema.SCHEMATA s LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
       WHERE s.SCHEMA_NAME LIKE ? GROUP BY s.SCHEMA_NAME`, [like]);
    const [grants] = await connection.query("SELECT Db AS db, User AS user FROM mysql.db WHERE User LIKE ?", [like]);
    answer(schemas.map(({ name, size }) => ({
      database: name,
      disk_usage: Number(size),
      users: grants.filter((grant) => grant.db.replaceAll("\\_", "_") === name).map((grant) => grant.user),
    })));
  } else if (func === "list_users") {
    const [users] = await connection.query("SELECT DISTINCT User AS user FROM mysql.user WHERE User LIKE ?", [like]);
    const [grants] = await connection.query("SELECT Db AS db, User AS user FROM mysql.db WHERE User LIKE ?", [like]);
    answer(users.map(({ user }) => ({
      user,
      databases: grants.filter((grant) => grant.user === user).map((grant) => grant.db.replaceAll("\\_", "_")),
    })));
  } else if (func === "create_database") {
    if (!owned(args.name)) throw new Error(`The name must begin with “${prefix}”.`);
    await connection.query(`CREATE DATABASE \`${args.name}\``);
    answer(null);
  } else if (func === "create_user") {
    if (!owned(args.name)) throw new Error(`The name must begin with “${prefix}”.`);
    if (!/^[A-Za-z0-9]{12,}$/u.test(args.password ?? "")) throw new Error("The password is too weak.");
    await connection.query("CREATE USER ?@'%' IDENTIFIED BY ?", [args.name, args.password]);
    answer(null);
  } else if (func === "set_privileges_on_database") {
    if (!owned(args.user) || !owned(args.database)) throw new Error("Unknown user or database.");
    const target = `\`${escaped(args.database)}\`.*`;
    await connection.query(`REVOKE ALL PRIVILEGES ON ${target} FROM ?@'%'`, [args.user]).catch(() => undefined);
    await connection.query(`GRANT ${privilegeList(args.privileges)} ON ${target} TO ?@'%'`, [args.user]);
    answer(null);
  } else if (func === "revoke_access_to_database") {
    if (!owned(args.user) || !owned(args.database)) throw new Error("Unknown user or database.");
    await connection.query(`REVOKE ALL PRIVILEGES ON \`${escaped(args.database)}\`.* FROM ?@'%'`, [args.user]);
    answer(null);
  } else if (func === "dump_database_schema") {
    // Shaped like mysqldump --no-data: a header, then one CREATE statement per object.
    if (!owned(args.dbname)) throw new Error("Unknown database.");
    const [objects] = await connection.query(
      `SELECT CONCAT('CREATE ', IF(TABLE_TYPE = 'VIEW', 'VIEW', 'TABLE'), ' \`', TABLE_NAME, '\`') AS statement
       FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?
       UNION ALL SELECT CONCAT('CREATE ', ROUTINE_TYPE, ' \`', ROUTINE_NAME, '\`') FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?
       UNION ALL SELECT CONCAT('CREATE TRIGGER \`', TRIGGER_NAME, '\`') FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?
       UNION ALL SELECT CONCAT('CREATE EVENT \`', EVENT_NAME, '\`') FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ?`,
      [args.dbname, args.dbname, args.dbname, args.dbname]);
    const header = `-- MariaDB dump\n--\n-- Host: localhost    Database: ${args.dbname}\n/*!40101 SET NAMES utf8mb4 */;\n`;
    answer(header + objects.map(({ statement }) => `${statement} (...);\n`).join(""));
  } else answer(null, [`The stand-in does not implement Mysql::${func}.`]);
} catch (error) {
  answer(null, [error instanceof Error ? error.message.replace(args.password ?? "\u0000", "[hidden]") : "Failed."]);
} finally {
  await connection.end();
}
