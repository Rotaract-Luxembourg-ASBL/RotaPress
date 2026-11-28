import { MARIADB_COLLATION } from "../../db/mariadb/connection.mjs";

/*
 * Exact structural check of a live MariaDB schema against a Drizzle snapshot plus
 * the triggers declared by reviewed migrations. Runs before a migration is marked
 * applied, because MariaDB DDL commits implicitly and cannot be rolled back.
 */

const ledgerTable = "rotapress_migration";

/** Normalizes MariaDB COLUMN_TYPE and Drizzle snapshot types to one vocabulary. */
export function normalizeColumnType(type) {
  const value = String(type).toLowerCase().trim();
  if (value === "tinyint(1)" || value === "boolean") return "boolean";
  if (value === "longtext" || value === "json") return "json";
  return value.replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/u, "$1");
}

function group(rows, key) {
  const result = new Map();
  for (const row of rows) {
    const list = result.get(row[key]) ?? [];
    list.push(row);
    result.set(row[key], list);
  }
  return result;
}

async function liveSchema(client) {
  const query = async (sql) => (await client.query(sql))[0];
  return {
    tables: await query(
      "SELECT TABLE_NAME AS tableName, ENGINE AS engine, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'",
    ),
    columns: await query(
      "SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLLATION_NAME AS collation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()",
    ),
    indexes: await query(
      "SELECT TABLE_NAME AS tableName, INDEX_NAME AS name, NON_UNIQUE AS nonUnique, COLUMN_NAME AS columnName FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
    ),
    foreignKeys: await query(
      "SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS name, REFERENCED_TABLE_NAME AS referenced FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()",
    ),
    checks: await query(
      "SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS name FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()",
    ),
    triggers: await query(
      "SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()",
    ),
  };
}

function expectedIndexes(table) {
  const indexes = new Map();
  const primary = Object.values(table.compositePrimaryKeys ?? {})[0]?.columns
    ?? Object.values(table.columns).filter((column) => column.primaryKey).map((column) => column.name);
  if (primary.length) indexes.set("PRIMARY", { unique: true, columns: primary });
  for (const unique of Object.values(table.uniqueConstraints ?? {}))
    indexes.set(unique.name, { unique: true, columns: unique.columns });
  for (const index of Object.values(table.indexes ?? {}))
    indexes.set(index.name, { unique: Boolean(index.isUnique), columns: index.columns });
  return indexes;
}

function checkTable(problems, name, table, live) {
  const liveTable = live.tables.get(name)?.[0];
  if (!liveTable) return problems.push(`missing table ${name}`);
  if (String(liveTable.engine).toLowerCase() !== "innodb") problems.push(`${name} is not InnoDB`);
  if (liveTable.collation !== MARIADB_COLLATION) problems.push(`${name} uses collation ${liveTable.collation}`);
  const columns = new Map((live.columns.get(name) ?? []).map((column) => [column.name, column]));
  for (const column of Object.values(table.columns)) {
    const actual = columns.get(column.name);
    if (!actual) { problems.push(`missing column ${name}.${column.name}`); continue; }
    columns.delete(column.name);
    const type = normalizeColumnType(column.type);
    if (normalizeColumnType(actual.type) !== type)
      problems.push(`${name}.${column.name} is ${actual.type}, expected ${column.type}`);
    if ((actual.nullable === "YES") === Boolean(column.notNull))
      problems.push(`${name}.${column.name} nullability differs`);
    const collation = type === "json" ? "utf8mb4_bin" : MARIADB_COLLATION;
    if (actual.collation && actual.collation !== collation)
      problems.push(`${name}.${column.name} uses collation ${actual.collation}`);
  }
  for (const extra of columns.keys()) problems.push(`unexpected column ${name}.${extra}`);
  const foreignKeys = new Set((live.foreignKeys.get(name) ?? []).map((key) => key.name));
  for (const key of Object.values(table.foreignKeys ?? {}))
    if (!foreignKeys.delete(key.name)) problems.push(`missing foreign key ${key.name}`);
  for (const extra of foreignKeys) problems.push(`unexpected foreign key ${extra}`);
  const indexes = group(live.indexes.get(name) ?? [], "name");
  for (const [indexName, expected] of expectedIndexes(table)) {
    const actual = indexes.get(indexName);
    indexes.delete(indexName);
    if (!actual) { problems.push(`missing index ${name}.${indexName}`); continue; }
    if (actual.map((part) => part.columnName).join(",") !== expected.columns.join(",")
        || (Number(actual[0].nonUnique) === 0) !== expected.unique)
      problems.push(`index ${name}.${indexName} differs`);
  }
  // InnoDB adds an index named after a foreign key when no existing index covers it.
  const fkNames = new Set(Object.keys(table.foreignKeys ?? {}));
  for (const extra of indexes.keys())
    if (!fkNames.has(extra)) problems.push(`unexpected index ${name}.${extra}`);
  const checks = new Set((live.checks.get(name) ?? []).map((check) => check.name));
  for (const check of Object.values(table.checkConstraint ?? {}))
    if (!checks.delete(check.name)) problems.push(`missing check ${check.name}`);
  // MariaDB adds JSON_VALID checks named after each JSON column.
  for (const extra of checks)
    if (normalizeColumnType(table.columns[extra]?.type ?? "") !== "json")
      problems.push(`unexpected check ${name}.${extra}`);
}

/**
 * @param {{ query: (sql: string) => Promise<[unknown, unknown]> }} client migrator connection
 * @param {{ tables: Record<string, any> }} snapshot Drizzle snapshot after the migration
 * @param {Iterable<string>} triggers trigger names declared by applied migrations
 * @returns {Promise<string[]>} problems; empty when the schema matches exactly
 */
export async function verifyMariaDbSchema(client, snapshot, triggers) {
  const raw = await liveSchema(client);
  const live = {
    tables: group(raw.tables, "tableName"),
    columns: group(raw.columns, "tableName"),
    indexes: group(raw.indexes, "tableName"),
    foreignKeys: group(raw.foreignKeys, "tableName"),
    checks: group(raw.checks, "tableName"),
  };
  const problems = [];
  for (const [name, table] of Object.entries(snapshot.tables)) checkTable(problems, name, table, live);
  for (const name of live.tables.keys())
    if (name !== ledgerTable && !(name in snapshot.tables)) problems.push(`unexpected table ${name}`);
  const liveTriggers = new Set(raw.triggers.map((trigger) => trigger.name));
  for (const trigger of triggers) if (!liveTriggers.has(trigger)) problems.push(`missing trigger ${trigger}`);
  return problems;
}
