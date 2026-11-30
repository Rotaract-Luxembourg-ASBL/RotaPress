import { createHash } from "node:crypto";
import {
  and,
  eq,
  getTableColumns,
  or,
  sql,
  type Column,
  type SQL,
} from "drizzle-orm";
import {
  getTableConfig,
  type AnyMySqlColumn,
  type MySqlInsertValue,
  type MySqlTable,
  type MySqlUpdateSetSource,
} from "drizzle-orm/mysql-core";
import { transactionLock, transactionLockSlots } from "../../../../db/mariadb/schema/locks";
import { createMariaDbDatabase, type MariaDbDatabase } from "./client";
import type { DatabaseEngine } from "../database_target";

/*
 * MariaDB 11.4 engine module, selected by the `@engine` alias in
 * db/mariadb/tsconfig.json. It exports the same names as the PostgreSQL engine module
 * so shared services compile against whichever engine the build selects. MariaDB has
 * no RETURNING for updates or ON CONFLICT, so these helpers read primary keys, lock
 * and re-read rows inside a transaction (a savepoint when already in one).
 */

export const databaseEngine: DatabaseEngine = "mariadb";
export const authDatabaseProvider = "mysql";
export type Database = MariaDbDatabase;
export type DatabaseTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];
export type DatabaseExecutor = Database | DatabaseTransaction;

export type DatabaseHandle = {
  db: Database;
  ping(): Promise<void>;
  close(): Promise<void>;
};

export function createDatabase(
  connection: string,
  connectionLimit = 10,
): DatabaseHandle {
  const { db, pool } = createMariaDbDatabase(connection, connectionLimit);
  return {
    db,
    ping: async () => {
      await db.execute(sql`select 1`);
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        pool.end((error) => (error ? reject(error) : resolve())),
      ),
  };
}

export { alias, unionAll } from "drizzle-orm/mysql-core";

/** Case-insensitive LIKE; the exact utf8mb4_nopad_bin collation is case sensitive. */
export const ilike = (column: Column | SQL.Aliased | SQL, pattern: string | SQL): SQL =>
  sql`lower(${column}) like lower(${pattern})`;
/** The database clock in UTC (every RotaPress session uses time_zone '+00:00'). */
export const sqlNow = (): SQL => sql`utc_timestamp(3)`;
/** The database clock plus a whole number of seconds. */
export const sqlNowPlusSeconds = (seconds: number | SQL): SQL =>
  sql`date_add(utc_timestamp(3), interval round(${seconds}) second)`;
/** Whether a JSON array of strings contains the text value. */
export const jsonArrayHasText = (array: Column | SQL, value: string | Column | SQL): SQL =>
  sql`json_contains(${array}, json_quote(${value}))`;
/** The current time; MariaDB's statement clock advances between statements. */
export const sqlClock = (): SQL => sql`utc_timestamp(3)`;

const jsonPath = (path: string[]) => {
  if (!path.every((key) => /^[A-Za-z][A-Za-z0-9_]*$/u.test(key)))
    throw new Error("Unsupported JSON key.");
  return sql.raw(`'$.${path.join(".")}'`);
};
/**
 * Text of a scalar JSON value at a fixed key path, or NULL. JSON columns use
 * utf8mb4_bin; the explicit exact collation lets the text join, compare and
 * UNION with ordinary utf8mb4_nopad_bin columns.
 */
export const jsonText = <T = string | null>(document: Column | SQL, ...path: string[]): SQL<T> =>
  sql<T>`(json_value(${document}, ${jsonPath(path)}) collate utf8mb4_nopad_bin)`;
/**
 * True only when the JSON value at the key path is the boolean true. JSON_VALUE reads
 * true as '1', so this compares the unquoted text, as PostgreSQL's `->>` does.
 */
export const jsonFlag = (document: Column | SQL, ...path: string[]): SQL<boolean> =>
  sql<boolean>`coalesce((json_unquote(json_extract(${document}, ${jsonPath(path)})) collate utf8mb4_nopad_bin) = 'true', false)`.mapWith(Boolean);
/** A JSON document as searchable text. */
export const jsonAsText = (document: Column | SQL): SQL => sql`${document}`;
/** Whether a JSON document is a string, object or array value. */
export const jsonTypeIs = (document: Column | SQL, type: "string" | "object" | "array"): SQL =>
  sql`json_type(${document}) = ${sql.raw(`'${type.toUpperCase()}'`)}`;
/** Rows where the condition holds (all rows without one), as a numeric aggregate. */
export const countWhere = (condition: SQL | undefined): SQL<number> =>
  (condition ? sql<number>`count(case when ${condition} then 1 end)` : sql<number>`count(*)`).mapWith(Number);
/** NULL-safe inequality of two scalar values. */
export const distinctFrom = (left: Column | SQL, right: Column | SQL): SQL =>
  sql`not (${left} <=> ${right})`;
/** NULL-safe structural inequality of two JSON documents (key order is ignored). */
export const jsonDistinctFrom = (left: Column | SQL, right: Column | SQL): SQL =>
  sql`(case when ${left} is null or ${right} is null then not (${left} <=> ${right}) else not json_equals(${left}, ${right}) end)`;
/**
 * A text value for user-visible ordering: Unicode, case and accent insensitive like
 * PostgreSQL's en_US collation, not the exact binary collation used for comparisons.
 */
export const textOrder = (value: Column | SQL): SQL => sql`(${value} collate utf8mb4_uca1400_ai_ci)`;
/** Descending order with NULL values last (MariaDB sorts NULL first by default). */
export const descNullsLast = (value: Column | SQL): SQL => sql`${value} is null, ${value} desc`;
/** A NULL that unions with uuid or text columns. */
export const typedNull = (type: "uuid" | "text"): SQL =>
  sql.raw(type === "uuid" ? "cast(null as char(36))" : "cast(null as char)");
/** The nth (1 or 2) delimited part of a text value; empty when absent, as split_part. */
export const splitPart = (value: SQL, delimiter: string, part: 1 | 2): SQL =>
  part === 1
    ? sql`substring_index(${value}, ${delimiter}, 1)`
    : sql`(case when locate(${delimiter}, ${value}) = 0 then '' else substring_index(substring_index(${value}, ${delimiter}, 2), ${delimiter}, -1) end)`;
/** Whether a text value matches a regular expression (case sensitive under the exact collation). */
export const matchesPattern = (value: SQL, pattern: string): SQL => sql`(${value} regexp ${pattern})`;
/** A validated identifier text as the engine's UUID type (VARCHAR(36) on MariaDB). */
export const asUuid = (value: SQL): SQL => sql`(${value})`;
/** Whether the boolean expression is true for any row of the group (as 0 or 1). */
export const anyTrue = (value: SQL): SQL => sql`max(case when ${value} then 1 else 0 end)`;
/** JSON text in a text column as a JSON document, or NULL when it is not valid JSON. */
export const jsonFromText = (text: Column | SQL): SQL =>
  sql`(case when json_valid(${text}) then ${text} else null end)`;
/**
 * A JSON document that may have been stored as a JSON-encoded string, decoded to the
 * document; invalid encoded strings become NULL instead of failing.
 */
export const jsonDocument = (document: Column | SQL): SQL => sql`(case when json_type(${document}) = 'STRING'
  then case when json_valid(json_unquote(${document})) then json_unquote(${document}) else null end
  else ${document} end)`;
/** The strings of a JSON array column as one searchable text value (its JSON text). */
export const stringListText = (list: Column | SQL): SQL => sql`${list}`;
/**
 * Whether a JSON object has a member whose value contains `field` and whose
 * `deadline` text is absent or not after `instant` (ISO-8601 text comparison).
 * JSON_TABLE walks the object's member values; EXISTS PATH matches PostgreSQL's `?`.
 */
export const jsonObjectHasDueMember = (
  document: Column | SQL,
  field: string,
  deadline: string,
  instant: string,
): SQL => sql`exists (select 1 from json_table(json_extract(${document}, '$.*'), '$[*]' columns (
    has_field int exists path ${jsonPath([field])},
    deadline_text varchar(64) path ${jsonPath([deadline])}
  )) as part
  where part.has_field = 1 and (part.deadline_text is null or part.deadline_text <= ${instant}))`;

type Key = [string, AnyMySqlColumn][];
type Row = Record<string, unknown>;

function primaryKey(table: MySqlTable): Key {
  const columns = Object.entries(getTableColumns(table)) as Key;
  const composite = getTableConfig(table).primaryKeys[0]?.columns;
  const key = composite
    ? columns.filter(([, column]) => composite.includes(column))
    : columns.filter(([, column]) => column.primary);
  if (!key.length) throw new Error(`${getTableConfig(table).name} has no primary key.`);
  return key;
}

function keyFilter(key: Key, row: Row): SQL {
  return and(...key.map(([name, column]) => eq(column, row[name])))!;
}

function withKey(key: Key, value: Row): Row {
  const filled = { ...value };
  for (const [name, column] of key) {
    if (filled[name] === undefined && column.defaultFn) filled[name] = column.defaultFn();
    if (filled[name] === undefined)
      throw new Error(`An insert needs the ${column.name} primary key value.`);
  }
  return filled;
}

async function selectByKey<TTable extends MySqlTable>(
  executor: DatabaseExecutor,
  table: TTable,
  key: Key,
  rows: Row[],
): Promise<TTable["$inferSelect"][]> {
  const found = (await executor
    .select()
    .from(table)
    .where(or(...rows.map((row) => keyFilter(key, row))))) as unknown as Row[];
  const identity = (row: Row) => key.map(([name]) => String(row[name])).join("\u0000");
  const byKey = new Map(found.map((row) => [identity(row), row]));
  return rows
    .map((row) => byKey.get(identity(row)))
    .filter((row): row is Row => row !== undefined) as TTable["$inferSelect"][];
}

/** The driver error behind Drizzle's query wrapper. */
function driverFailure(error: unknown): { errno: number; sqlMessage: string } | null {
  for (let current = error, depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    const { errno, sqlMessage, cause } = current as { errno?: unknown; sqlMessage?: unknown; cause?: unknown };
    if (typeof errno === "number")
      return { errno, sqlMessage: typeof sqlMessage === "string" ? sqlMessage : "" };
    current = cause;
  }
  return null;
}

/** The unique key a duplicate-key failure names, or null for any other failure. */
function duplicateKeyName(error: unknown): string | null {
  const failure = driverFailure(error);
  if (failure?.errno !== 1062) return null;
  return /for key '(?:[^'.]*\.)?([^']+)'$/u.exec(failure.sqlMessage)?.[1] ?? "";
}

function uniqueKeyName(table: MySqlTable, target: AnyMySqlColumn[]): string {
  const names = target.map((column) => column.name).join(",");
  const config = getTableConfig(table);
  if (primaryKey(table).map(([, column]) => column.name).join(",") === names) return "PRIMARY";
  for (const unique of config.uniqueConstraints)
    if (unique.columns.map((column) => column.name).join(",") === names) return String(unique.getName());
  for (const index of config.indexes)
    if (index.config.unique && index.config.columns.map((column) => (column as Column).name).join(",") === names)
      return index.config.name;
  for (const column of config.columns)
    if (column.isUnique && column.name === names) return column.uniqueName ?? `${config.name}_${names}_unique`;
  throw new Error(`${config.name} has no unique key on ${names}.`);
}

/**
 * Insert, or update the row matched by `target`. ON DUPLICATE KEY UPDATE matches
 * any unique key, so callers use it only where `target` is the one key that can collide.
 */
export async function upsert<TTable extends MySqlTable>(
  executor: DatabaseExecutor,
  table: TTable,
  values: MySqlInsertValue<TTable>,
  conflict: { target: AnyMySqlColumn | AnyMySqlColumn[]; set: MySqlUpdateSetSource<TTable> },
): Promise<void> {
  await executor.insert(table).values(values).onDuplicateKeyUpdate({ set: conflict.set });
}

/**
 * Inserts rows that do not collide with `target` (or any unique key); returns how
 * many. Each row is its own statement: a duplicate rolls back only that statement.
 * INSERT IGNORE is avoided because it also downgrades strict-mode errors.
 */
export async function insertIgnoringDuplicates<TTable extends MySqlTable>(
  executor: DatabaseExecutor,
  table: TTable,
  rows: MySqlInsertValue<TTable>[],
  target?: AnyMySqlColumn[],
): Promise<number> {
  const expected = target ? uniqueKeyName(table, target) : null;
  let inserted = 0;
  for (const row of rows) {
    try {
      await executor.insert(table).values(row);
      inserted += 1;
    } catch (error) {
      const duplicate = duplicateKeyName(error);
      if (duplicate === null || (expected !== null && duplicate !== expected)) throw error;
    }
  }
  return inserted;
}

/** Projected columns of a returned row, keyed as in the projection. */
export type Projection = Record<string, AnyMySqlColumn>;
export type Projected<P extends Projection> = {
  [K in keyof P]: P[K]["_"]["notNull"] extends true
    ? P[K]["_"]["data"]
    : P[K]["_"]["data"] | null;
};
type Returned<TTable extends MySqlTable, P extends Projection | undefined> =
  P extends Projection ? Projected<P> : TTable["$inferSelect"];

/** Selects the projection's columns, under its keys, from full rows of `table`. */
function project<TTable extends MySqlTable, P extends Projection | undefined>(
  table: TTable,
  rows: Row[],
  projection: P,
): Returned<TTable, P>[] {
  if (!projection) return rows as Returned<TTable, P>[];
  const keys = new Map(Object.entries(getTableColumns(table)).map(([name, column]) => [column, name]));
  const fields = Object.entries(projection).map(([name, column]) => {
    const source = keys.get(column);
    if (!source) throw new Error("A returned column must belong to the written table.");
    return [name, source] as const;
  });
  return rows.map((row) => Object.fromEntries(fields.map(([name, source]) => [name, row[source]]))) as Returned<TTable, P>[];
}

/** Inserts rows and returns them as stored (or the projected columns). */
export async function insertReturning<TTable extends MySqlTable, P extends Projection | undefined = undefined>(
  executor: DatabaseExecutor,
  table: TTable,
  values: MySqlInsertValue<TTable> | MySqlInsertValue<TTable>[],
  projection?: P,
): Promise<Returned<TTable, P>[]> {
  const key = primaryKey(table);
  const rows = (Array.isArray(values) ? values : [values]).map((value) => withKey(key, value as Row));
  if (!rows.length) return [];
  await executor.insert(table).values(rows as MySqlInsertValue<TTable>[]);
  return project(table, await selectByKey(executor, table, key, rows), projection as P);
}

/** Updates matching rows and returns them after the update (or the projected columns). */
export async function updateReturning<TTable extends MySqlTable, P extends Projection | undefined = undefined>(
  executor: DatabaseExecutor,
  table: TTable,
  set: MySqlUpdateSetSource<TTable>,
  where: SQL | undefined,
  projection?: P,
): Promise<Returned<TTable, P>[]> {
  const key = primaryKey(table);
  return executor.transaction(async (tx) => {
    const keys = (await tx
      .select(Object.fromEntries(key))
      .from(table)
      .where(where)
      .for("update")) as unknown as Row[];
    if (!keys.length) return [];
    await tx
      .update(table)
      .set(set)
      .where(and(where, or(...keys.map((row) => keyFilter(key, row)))));
    return project(table, await selectByKey(tx, table, key, keys), projection as P);
  });
}

/** Deletes matching rows and returns them as they were (or the projected columns). */
export async function deleteReturning<TTable extends MySqlTable, P extends Projection | undefined = undefined>(
  executor: DatabaseExecutor,
  table: TTable,
  where: SQL | undefined,
  projection?: P,
): Promise<Returned<TTable, P>[]> {
  const key = primaryKey(table);
  return executor.transaction(async (tx) => {
    const found = (await tx.select().from(table).where(where).for("update")) as unknown as Row[];
    if (!found.length) return [];
    await tx.delete(table).where(or(...found.map((row) => keyFilter(key, row))));
    return project(table, found, projection as P);
  });
}

/**
 * Runs `work` holding a lock on `key` until the transaction ends. Without `wait`,
 * returns `{ acquired: false }` immediately when another transaction holds it; a
 * waiting lock gives up after 30 s. The key selects one of the fixed rows of
 * `transaction_lock` (migration 0009), which stay inside this installation's database.
 */
export async function withTransactionLock<T>(
  tx: DatabaseTransaction,
  key: string,
  wait: boolean,
  work: () => Promise<T>,
): Promise<{ acquired: false } | { acquired: true; value: T }> {
  // GET_LOCK belongs to the connection and would end before COMMIT, letting a waiter
  // read the state this transaction is still changing. A row lock ends with the
  // transaction, like pg_advisory_xact_lock; keys sharing a slot only wait longer.
  const slot = createHash("sha256").update(key).digest().readUInt32BE(0) % transactionLockSlots;
  let locked: unknown[];
  try {
    locked = await rawRows(
      tx,
      sql`select ${transactionLock.slot} from ${transactionLock}
        where ${transactionLock.slot} = ${slot} for update ${wait ? sql`wait 30` : sql`nowait`}`,
    );
  } catch (error) {
    if (driverFailure(error)?.errno === 1205) return { acquired: false };
    throw error;
  }
  if (locked.length !== 1)
    throw new Error("The MariaDB transaction lock rows are missing. Apply the reviewed migrations.");
  return { acquired: true, value: await work() };
}

/** Locks the rows matching `condition` until the transaction ends. */
export async function lockRows(
  tx: DatabaseExecutor,
  table: MySqlTable,
  condition: SQL,
  strength: "share" | "update",
): Promise<void> {
  // MariaDB spells PostgreSQL's FOR SHARE as LOCK IN SHARE MODE.
  await tx.execute(
    sql`select 1 from ${table} where ${condition} ${strength === "share" ? sql`lock in share mode` : sql`for update`}`,
  );
}

/** Rows matched by an update or delete (mysql2 sets CLIENT_FOUND_ROWS). */
export const affectedRows = (
  result: readonly [{ affectedRows: number }, ...unknown[]],
): number => result[0].affectedRows;

/** Rows of a raw query that uses only SQL both engines understand. */
export async function rawRows<T>(executor: DatabaseExecutor, query: SQL): Promise<T[]> {
  return (await executor.execute(query))[0] as unknown as T[];
}
