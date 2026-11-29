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
  return value.replace(/^(tinyint|smallint|mediumint|int|bigint)\(\d+\)/u, "$1");
}

function sqlTokens(value, table) {
  const tokens = String(value).match(/'(?:''|\\.|[^'\\])*'|`[^`]+`|[a-z0-9_$]+|!=|<>|>=|<=|\S/giu) ?? [];
  return tokens
    .map((token) => token.startsWith("'") ? token : token.replace(/^`([a-z0-9_$]+)`$/iu, "$1").toLowerCase())
    .filter((token, index, list) => !table || !(
      (token === table && list[index + 1] === ".") || (token === "." && list[index - 1] === table)
    ))
    .map((token) => token === "!=" ? "<>" : token);
}

function splitAtDepthZero(tokens, operator) {
  let depth = 0;
  const parts = [[]];
  for (const token of tokens) {
    if (token === operator && depth === 0) {
      parts.push([]);
      continue;
    }
    if (token === "(") depth += 1;
    if (token === ")") depth -= 1;
    parts.at(-1).push(token);
  }
  return parts;
}

function unwrap(tokens) {
  while (tokens[0] === "(" && tokens.at(-1) === ")") {
    let depth = 0;
    const close = tokens.findIndex((token) => {
      if (token === "(") depth += 1;
      if (token === ")") depth -= 1;
      return depth === 0;
    });
    if (close !== tokens.length - 1) break;
    tokens = tokens.slice(1, -1);
  }
  return tokens;
}

function checkExpression(tokens) {
  const expression = unwrap(tokens);
  // MariaDB omits parentheses around AND terms within an OR expression.
  // Preserve precedence and compare other SQL constructs as written.
  if (!expression.includes("between") && !expression.includes("case")) {
    for (const operator of ["or", "and"]) {
      const parts = splitAtDepthZero(expression, operator);
      if (parts.length > 1) return `${operator}(${parts.map(checkExpression).join(",")})`;
    }
  }
  return expression.join(" ");
}

function columnDefault(value) {
  if (value == null || (typeof value === "string" && /^null$/iu.test(value))) return null;
  if (typeof value === "boolean") return String(Number(value));
  return unwrap(sqlTokens(value)).join(" ");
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
    definer: (await query("SELECT CURRENT_USER() AS definer"))[0].definer,
    tables: await query(
      "SELECT TABLE_NAME AS tableName, ENGINE AS engine, TABLE_COLLATION AS collation FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'",
    ),
    columns: await query(
      "SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLLATION_NAME AS collation, COLUMN_DEFAULT AS defaultValue, EXTRA AS extra, GENERATION_EXPRESSION AS generation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()",
    ),
    indexes: await query(
      "SELECT TABLE_NAME AS tableName, INDEX_NAME AS name, NON_UNIQUE AS nonUnique, COLUMN_NAME AS columnName, SUB_PART AS prefixLength FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
    ),
    foreignKeys: await query(
      `SELECT f.TABLE_NAME AS tableName, f.CONSTRAINT_NAME AS name, f.UPDATE_RULE AS onUpdate,
              f.DELETE_RULE AS onDelete, k.COLUMN_NAME AS columnName, k.REFERENCED_COLUMN_NAME AS referencedColumn,
              k.REFERENCED_TABLE_NAME AS referencedTable, k.REFERENCED_TABLE_SCHEMA = DATABASE() AS localTarget
         FROM information_schema.REFERENTIAL_CONSTRAINTS f
         JOIN information_schema.KEY_COLUMN_USAGE k ON k.CONSTRAINT_SCHEMA = f.CONSTRAINT_SCHEMA
          AND k.TABLE_NAME = f.TABLE_NAME AND k.CONSTRAINT_NAME = f.CONSTRAINT_NAME
        WHERE f.CONSTRAINT_SCHEMA = DATABASE() ORDER BY k.ORDINAL_POSITION`,
    ),
    checks: await query(
      "SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS name, CHECK_CLAUSE AS clause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()",
    ),
    triggers: await query(
      `SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS tableName, ACTION_TIMING AS timing,
              EVENT_MANIPULATION AS event, ACTION_ORDER AS actionOrder, ACTION_STATEMENT AS body, DEFINER AS definer
         FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()`,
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
  const checks = new Map((live.checks.get(name) ?? []).map((check) => [check.name, check.clause]));
  for (const column of Object.values(table.columns)) {
    const actual = columns.get(column.name);
    if (!actual) { problems.push(`missing column ${name}.${column.name}`); continue; }
    columns.delete(column.name);
    const type = normalizeColumnType(column.type);
    const actualType = normalizeColumnType(actual.type);
    if (actualType !== type && !(type === "json" && actualType === "longtext"))
      problems.push(`${name}.${column.name} is ${actual.type}, expected ${column.type}`);
    if ((actual.nullable === "YES") === Boolean(column.notNull))
      problems.push(`${name}.${column.name} nullability differs`);
    const collation = type === "json" ? "utf8mb4_bin" : MARIADB_COLLATION;
    if (actual.collation && actual.collation !== collation)
      problems.push(`${name}.${column.name} uses collation ${actual.collation}`);
    if (columnDefault(actual.defaultValue) !== columnDefault(column.default))
      problems.push(`${name}.${column.name} default differs`);
    if (/\bauto_increment\b/iu.test(actual.extra) !== Boolean(column.autoincrement))
      problems.push(`${name}.${column.name} auto increment differs`);
    if (checkExpression(sqlTokens(actual.generation ?? "", name)) !==
        checkExpression(sqlTokens(column.generated?.as ?? "", name)) ||
        (column.generated && !actual.extra.toLowerCase().includes(`${column.generated.type} generated`)))
      problems.push(`${name}.${column.name} generation differs`);
    if (type === "json") {
      if (sqlTokens(checks.get(column.name)).join(" ") !== `json_valid ( ${column.name} )`)
        problems.push(`${name}.${column.name} JSON validation differs`);
      checks.delete(column.name);
    }
  }
  for (const extra of columns.keys()) problems.push(`unexpected column ${name}.${extra}`);
  const foreignKeys = group(live.foreignKeys.get(name) ?? [], "name");
  const rule = (value) => String(value ?? "no action").toLowerCase().replace(/^restrict$/u, "no action");
  for (const key of Object.values(table.foreignKeys ?? {}))
    if (!foreignKeys.has(key.name)) problems.push(`missing foreign key ${key.name}`);
    else {
      const actual = foreignKeys.get(key.name);
      foreignKeys.delete(key.name);
      if (actual.map((part) => part.columnName).join(",") !== key.columnsFrom.join(",") ||
          actual.map((part) => part.referencedColumn).join(",") !== key.columnsTo.join(",") ||
          actual.some((part) => !Number(part.localTarget) || part.referencedTable !== key.tableTo ||
            rule(part.onDelete) !== rule(key.onDelete) || rule(part.onUpdate) !== rule(key.onUpdate)))
        problems.push(`foreign key ${key.name} differs`);
    }
  for (const extra of foreignKeys.keys()) problems.push(`unexpected foreign key ${extra}`);
  const indexes = group(live.indexes.get(name) ?? [], "name");
  for (const [indexName, expected] of expectedIndexes(table)) {
    const actual = indexes.get(indexName);
    indexes.delete(indexName);
    if (!actual) { problems.push(`missing index ${name}.${indexName}`); continue; }
    if (actual.map((part) => part.columnName).join(",") !== expected.columns.join(",")
        || (Number(actual[0].nonUnique) === 0) !== expected.unique || actual.some((part) => part.prefixLength !== null))
      problems.push(`index ${name}.${indexName} differs`);
  }
  // InnoDB adds an index named after a foreign key when no existing index covers it.
  const fkNames = new Set(Object.keys(table.foreignKeys ?? {}));
  for (const extra of indexes.keys())
    if (!fkNames.has(extra)) problems.push(`unexpected index ${name}.${extra}`);
  for (const check of Object.values(table.checkConstraint ?? {})) {
    const actual = checks.get(check.name);
    checks.delete(check.name);
    if (actual === undefined) problems.push(`missing check ${check.name}`);
    else if (checkExpression(sqlTokens(actual, name)) !== checkExpression(sqlTokens(check.value, name)))
      problems.push(`check ${check.name} differs`);
  }
  for (const extra of checks.keys()) problems.push(`unexpected check ${name}.${extra}`);
}

/**
 * @param {{ query: (sql: string) => Promise<[unknown, unknown]> }} client migrator connection
 * @param {{ tables: Record<string, object> }} snapshot Drizzle snapshot after the migration
 * @param {ReadonlyMap<string, { tableName: string, timing: string, event: string, body: string }>} triggers reviewed definitions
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
  const liveTriggers = new Map(raw.triggers.map((trigger) => [trigger.name, trigger]));
  const order = new Map();
  for (const [name, trigger] of triggers) {
    const actual = liveTriggers.get(name);
    liveTriggers.delete(name);
    const event = `${trigger.tableName}/${trigger.timing}/${trigger.event}`;
    const position = (order.get(event) ?? 0) + 1;
    order.set(event, position);
    if (!actual) problems.push(`missing trigger ${name}`);
    else if (actual.definer !== raw.definer || actual.tableName !== trigger.tableName ||
        actual.timing !== trigger.timing || actual.event !== trigger.event ||
        Number(actual.actionOrder) !== position ||
        sqlTokens(actual.body.replace(/;\s*$/u, "")).join(" ") !== sqlTokens(trigger.body).join(" "))
      problems.push(`trigger ${name} differs`);
  }
  for (const name of liveTriggers.keys()) problems.push(`unexpected trigger ${name}`);
  return problems;
}
