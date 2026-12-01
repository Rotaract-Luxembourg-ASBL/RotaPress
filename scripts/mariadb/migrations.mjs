import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import {
  MARIADB_COLLATION,
  assertSupportedMariaDb,
  configureMariaDbSession,
  mariaDbAccountPrefix,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { verifyMariaDbSchema } from "./schema_check.mjs";

// The project or release root; prebuilt releases ship this runner without local tooling.
const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/*
 * Forward-only MariaDB migration engine. MariaDB DDL commits implicitly, so the
 * ledger records per-statement progress. An interrupted DDL statement is atomic
 * (MariaDB 10.6+), so on resume only that one statement may report that its
 * object already exists. Data statements commit together with their progress.
 * The live schema must match the migration's snapshot before it is marked applied.
 */

export const defaultMariaDbMigrations = resolve(root, "db", "mariadb", "migrations");
const ledger = "rotapress_migration";
const ddl = /^(create|alter|drop|rename|truncate)\b/iu;
const data = /^(insert|update|delete|replace)\b/iu;
const guardBody = `BEGIN
  IF SUBSTRING_INDEX(USER(), '@', 1) <> SUBSTRING_INDEX(CURRENT_USER(), '@', 1) THEN
    SIGNAL SQLSTATE '42000' SET MESSAGE_TEXT = 'Protected RotaPress record', MYSQL_ERRNO = 1142;
  END IF;
END`;
const ledgerTriggers = new Map(["INSERT", "UPDATE", "DELETE"].map((event) => [
  `${ledger}_${event.toLowerCase()}_guard`,
  { tableName: ledger, timing: "BEFORE", event, body: guardBody },
]));

/**
 * @typedef {{ tag: string, position: number, checksum: string, statements: string[],
 *   snapshot: { tables: Record<string, object> } }} MariaDbMigration
 * @param {string} [folder]
 * @returns {MariaDbMigration[]}
 */
export function readMariaDbMigrations(folder = defaultMariaDbMigrations) {
  const journal = JSON.parse(readFileSync(resolve(folder, "meta", "_journal.json"), "utf8"));
  if (journal.dialect !== "mysql") throw new Error("The MariaDB migration journal has the wrong dialect.");
  return journal.entries.map((entry, position) => {
    if (entry.idx !== position || !/^\d{4}_[a-z0-9_]+$/u.test(entry.tag))
      throw new Error("The MariaDB migration journal is out of order.");
    // Normalize line endings: Windows checkouts and Linux hosts must agree on checksums.
    const text = readFileSync(resolve(folder, `${entry.tag}.sql`), "utf8").replaceAll("\r\n", "\n");
    // Leading comment lines would hide a DDL statement from transaction classification.
    const statements = text.split("--> statement-breakpoint")
      .map((part) => part.replace(/^(?:\s*(?:--[^\n]*(?:\n|$)|\/\*(?![!M])[\s\S]*?\*\/))+/u, "").trim())
      .filter(Boolean);
    if (statements.some((statement) => !ddl.test(statement) && !data.test(statement)))
      throw new Error(`Unsupported statement in MariaDB migration ${entry.tag}. Use ordinary DDL or transactional DML.`);
    const snapshot = JSON.parse(readFileSync(
      resolve(folder, "meta", `${String(position).padStart(4, "0")}_snapshot.json`), "utf8"));
    return {
      tag: entry.tag,
      position,
      checksum: createHash("sha256").update(text).digest("hex"),
      statements,
      snapshot,
    };
  });
}

/** Reviewed trigger definitions that should exist after the given migrations. */
export function declaredTriggers(migrations) {
  const triggers = new Map(ledgerTriggers);
  for (const migration of migrations)
    for (const statement of migration.statements) {
      const created = /^create\s+(?:or\s+replace\s+)?trigger\s+(?:if\s+not\s+exists\s+)?`?(\w+)`?\s+(before|after)\s+(insert|update|delete)\s+on\s+`?(\w+)`?\s+for\s+each\s+row\s+([\s\S]+)$/iu.exec(statement);
      if (created) {
        const [, name, timing, event, tableName, body] = created;
        triggers.set(name, { tableName, timing: timing.toUpperCase(), event: event.toUpperCase(), body: body.replace(/;\s*$/u, "") });
      }
      const dropped = /^drop\s+trigger\s+(?:if\s+exists\s+)?`?(\w+)`?/iu.exec(statement);
      if (dropped) triggers.delete(dropped[1]);
    }
  return triggers;
}

/** Validates history and returns pending work, resuming an interrupted migration. */
export function planMariaDbMigrations(migrations, appliedRows) {
  const rows = [...appliedRows].sort((a, b) => a.position - b.position);
  if (rows.length > migrations.length)
    throw new Error("This database was migrated by a newer RotaPress release; deploy that release or newer.");
  rows.forEach((row, index) => {
    const migration = migrations[index];
    if (row.position !== index || row.tag !== migration.tag)
      throw new Error("The MariaDB migration ledger does not match this release's history.");
    if (row.checksum !== migration.checksum)
      throw new Error(`Applied migration ${row.tag} was changed; migrations are forward-only.`);
    const count = migration.statements.length;
    if (row.statementCount !== count || !Number.isInteger(row.completed) || row.completed < 0 || row.completed > count ||
        (row.state !== "applied" && row.state !== "applying") ||
        (row.state === "applied" && row.completed !== count))
      throw new Error(`The MariaDB migration ledger has invalid progress for ${row.tag}.`);
    if (row.state !== "applied" && index !== rows.length - 1)
      throw new Error("The MariaDB migration ledger has an unfinished migration before others.");
  });
  const last = rows.at(-1);
  const resume = last && last.state !== "applied"
    ? [{ ...migrations[last.position], resumeFrom: Number(last.completed) }] : [];
  return [...resume, ...migrations.slice(rows.length).map((migration) => ({ ...migration, resumeFrom: null }))];
}

export function migrationLockName(database) {
  return `rotapress_migrate_${createHash("sha256").update(database).digest("hex").slice(0, 32)}`;
}

async function rows(client, sql, values = []) {
  return (await client.query(sql, values))[0];
}

async function prepareDatabase(client, database) {
  const [schema] = await rows(client,
    "SELECT DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()");
  if (schema?.collation !== MARIADB_COLLATION)
    await client.query(`ALTER DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE ${MARIADB_COLLATION}`);
  await client.query(`CREATE TABLE IF NOT EXISTS \`${ledger}\` (
    tag varchar(128) NOT NULL PRIMARY KEY,
    position int NOT NULL UNIQUE,
    checksum varchar(64) NOT NULL,
    statement_count int NOT NULL,
    completed int NOT NULL,
    state varchar(16) NOT NULL CHECK (state IN ('applying', 'applied')),
    started_at datetime(3) NOT NULL,
    finished_at datetime(3) NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=${MARIADB_COLLATION}`);
  for (const [name, { timing, event, tableName, body }] of ledgerTriggers)
    await client.query(`CREATE TRIGGER IF NOT EXISTS \`${name}\`
      ${timing} ${event} ON \`${tableName}\` FOR EACH ROW ${body}`);
}

/** Whether an interrupted DDL statement already took effect before the process stopped. */
async function alreadyPresent(client, statement, error) {
  // InnoDB reports a duplicate foreign key as generic errno 1005; confirm it by name.
  const foreignKey = /^alter\s+table\s+`?(\w+)`?\s+add\s+constraint\s+`?(\w+)`?\s+foreign\s+key/iu.exec(statement);
  if (foreignKey && [1005, 1826].includes(error?.errno))
    return (await rows(client,
      "SELECT 1 FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?",
      [foreignKey[1], foreignKey[2]])).length > 0;
  const errno = error?.errno;
  return (errno === 1050 && /^create\s+table\b/iu.test(statement)) ||
    (errno === 1060 && /^alter\s+table\s+`?\w+`?\s+add\s+(?:column\s+)?`?\w+`?/iu.test(statement) && !foreignKey) ||
    (errno === 1061 && /^create\s+(?:unique\s+)?index\b/iu.test(statement)) ||
    (errno === 1359 && /^create\s+trigger\b/iu.test(statement)) ||
    // A check constraint that was already added, or already dropped.
    (errno === 1826 && /^alter\s+table\s+`?\w+`?\s+add\s+constraint\s+`?\w+`?\s+check\b/iu.test(statement)) ||
    (errno === 1091 && /^alter\s+table\s+`?\w+`?\s+drop\s+constraint\s+`?\w+`?;?$/iu.test(statement));
}

async function applyMigration(client, migration, interrupt) {
  const { tag, statements } = migration;
  const resumed = migration.resumeFrom;
  if (resumed === null)
    await client.query(
      `INSERT INTO \`${ledger}\` (tag, position, checksum, statement_count, completed, state, started_at)
       VALUES (?, ?, ?, ?, 0, 'applying', UTC_TIMESTAMP(3))`,
      [tag, migration.position, migration.checksum, statements.length]);
  for (let index = resumed ?? 0; index < statements.length; index += 1) {
    const statement = statements[index];
    await interrupt?.({ tag, index, phase: "before" });
    if (ddl.test(statement)) {
      try {
        await client.query(statement);
      } catch (error) {
        if (index !== resumed || !(await alreadyPresent(client, statement, error))) throw error;
      }
      await interrupt?.({ tag, index, phase: "after" });
      await client.query(`UPDATE \`${ledger}\` SET completed = ? WHERE tag = ?`, [index + 1, tag]);
    } else {
      await client.beginTransaction();
      try {
        await client.query(statement);
        await interrupt?.({ tag, index, phase: "after" });
        await client.query(`UPDATE \`${ledger}\` SET completed = ? WHERE tag = ?`, [index + 1, tag]);
        await client.commit();
      } catch (error) {
        await client.rollback();
        throw error;
      }
    }
  }
}

/**
 * Applies pending reviewed migrations through one serialized migrator connection.
 * @param {string} connection mariadb:// URL for the dedicated migrator account
 * @param {{ folder?: string, lockTimeoutSeconds?: number, through?: string,
 *   interrupt?: (step: { tag: string, index: number, phase: string }) => unknown }} [options]
 *   `through` stops after that migration, so a restore loads a backup into the
 *   schema it was taken from before newer migrations transform its rows.
 */
export async function applyMariaDbMigrations(connection, options = {}) {
  const target = mariaDbConnectionOptions(connection);
  const prefix = mariaDbAccountPrefix(target.user, "migrator");
  if (prefix === null || !target.database.startsWith(prefix))
    throw new Error("MariaDB migrations require the dedicated RotaPress migrator account.");
  const migrations = readMariaDbMigrations(options.folder);
  const last = options.through === undefined
    ? migrations.length - 1
    : migrations.findIndex((migration) => migration.tag === options.through);
  if (last < 0 && migrations.length) throw new Error("This release does not contain the requested migration.");
  const client = await mysql.createConnection(target);
  const lock = migrationLockName(target.database);
  let locked = false;
  try {
    await configureMariaDbSession(client);
    const [server] = await rows(client, "SELECT VERSION() AS version, @@default_storage_engine AS engine");
    assertSupportedMariaDb(server.version);
    if (String(server.engine).toLowerCase() !== "innodb")
      throw new Error("RotaPress requires InnoDB as the MariaDB default storage engine.");
    const [acquired] = await rows(client, "SELECT GET_LOCK(?, ?) AS ok", [lock, options.lockTimeoutSeconds ?? 60]);
    if (Number(acquired.ok) !== 1) throw new Error("Another RotaPress migration holds this database.");
    locked = true;
    await prepareDatabase(client, target.database);
    const applied = await migrationLedger(client);
    if (options.through !== undefined && applied.length > last + 1)
      throw new Error("The database is already past the requested migration.");
    const pending = planMariaDbMigrations(migrations, applied)
      .filter((migration) => migration.position <= last);
    for (const migration of pending) {
      await applyMigration(client, migration, options.interrupt);
      const problems = await verifyMariaDbSchema(client, migration.snapshot,
        declaredTriggers(migrations.slice(0, migration.position + 1)));
      if (problems.length)
        throw new Error(`Schema check failed after ${migration.tag}: ${problems.join("; ")}.`);
      await client.query(
        `UPDATE \`${ledger}\` SET state = 'applied', finished_at = UTC_TIMESTAMP(3) WHERE tag = ?`,
        [migration.tag]);
    }
    const latest = migrations[last];
    if (pending.length === 0 && latest) {
      const problems = await verifyMariaDbSchema(client, latest.snapshot,
        declaredTriggers(migrations.slice(0, last + 1)));
      if (problems.length) throw new Error(`Schema check failed for ${latest.tag}: ${problems.join("; ")}.`);
    }
    return pending.map((migration) => migration.tag);
  } finally {
    if (locked) await client.query("SELECT RELEASE_LOCK(?)", [lock]).catch(() => undefined);
    await client.end();
  }
}

function migrationLedger(client) {
  return rows(client, `SELECT tag, position, checksum, statement_count AS statementCount, completed, state FROM \`${ledger}\``);
}

/**
 * Runtime gate: serve only when every reviewed migration of this release is applied.
 * @param {{ query: (sql: string) => Promise<[unknown, unknown]> }} client
 */
export async function mariaDbSchemaIsCurrent(client, folder = defaultMariaDbMigrations) {
  const migrations = readMariaDbMigrations(folder);
  const applied = await migrationLedger(client).catch(() => null);
  if (!applied) return false;
  try {
    return planMariaDbMigrations(migrations, applied).length === 0;
  } catch {
    return false;
  }
}
