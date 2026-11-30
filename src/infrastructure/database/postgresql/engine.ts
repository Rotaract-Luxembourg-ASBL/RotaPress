import { sql, type Column, type SQL } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
  AnyPgColumn,
  IndexColumn,
  PgInsertValue,
  PgTable,
  PgUpdateSetSource,
} from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "../../../../db/schema";
import type { DatabaseEngine } from "../database_target";

/*
 * PostgreSQL 17 engine module, selected by the `@engine` alias in tsconfig.json.
 * Shared code imports `@engine` and `@schema/*`; db/mariadb/tsconfig.json points the
 * same aliases at the MariaDB engine, so each build type-checks one engine. The
 * dialect helpers below keep PostgreSQL's existing SQL; the MariaDB module exports
 * the same names with equivalent MariaDB statements.
 */

export const databaseEngine: DatabaseEngine = "postgresql";
export const authDatabaseProvider = "pg";
export type Database = NodePgDatabase<typeof schema>;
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
  const pool = new Pool({
    connectionString: connection,
    max: connectionLimit,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  pool.on("error", () => {
    console.error(
      JSON.stringify({
        event: "database_connection_lost",
        code: "DATABASE_UNAVAILABLE",
      }),
    );
  });
  const db = drizzle(pool, { schema });
  return {
    db,
    ping: async () => {
      await db.execute(sql`select 1`);
    },
    close: () => pool.end(),
  };
}

export { alias, unionAll } from "drizzle-orm/pg-core";
export { ilike } from "drizzle-orm";

/** The database clock, as PostgreSQL's transaction timestamp. */
export const sqlNow = (): SQL => sql`now()`;
/** The database clock plus a whole number of seconds. */
export const sqlNowPlusSeconds = (seconds: number | SQL): SQL =>
  sql`(now() + (${seconds}) * interval '1 second')`;
/** Whether a JSON array of strings contains the text value. */
export const jsonArrayHasText = (array: Column | SQL, value: string | Column | SQL): SQL =>
  sql`(${array} ? ${value})`;
/** The wall clock, which advances within a transaction. */
export const sqlClock = (): SQL => sql`clock_timestamp()`;

const jsonKey = (key: string) => {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(key)) throw new Error("Unsupported JSON key.");
  return sql.raw(`'${key}'`);
};
/** Text of a scalar JSON value at a fixed key path, or NULL. */
export function jsonText<T = string | null>(document: Column | SQL, ...path: string[]): SQL<T> {
  const steps = path.map((key, index) =>
    sql`${sql.raw(index === path.length - 1 ? "->>" : "->")}${jsonKey(key)}`);
  return sql<T>`(${document}${sql.join(steps)})`;
}
/** True only when the JSON value at the key path is the boolean true. */
export const jsonFlag = (document: Column | SQL, ...path: string[]): SQL<boolean> =>
  sql<boolean>`coalesce(${jsonText(document, ...path)}::boolean, false)`.mapWith(Boolean);
/** A JSON document as searchable text. */
export const jsonAsText = (document: Column | SQL): SQL => sql`${document}::text`;
/** Whether a JSON document is a string, object or array value. */
export const jsonTypeIs = (document: Column | SQL, type: "string" | "object" | "array"): SQL =>
  sql`jsonb_typeof(${document}) = ${sql.raw(`'${type}'`)}`;
/** Rows where the condition holds (all rows without one), as a numeric aggregate. */
export const countWhere = (condition: SQL | undefined): SQL<number> =>
  (condition ? sql<number>`count(*) filter (where ${condition})` : sql<number>`count(*)`).mapWith(Number);
/** NULL-safe inequality of two scalar values. */
export const distinctFrom = (left: Column | SQL, right: Column | SQL): SQL =>
  sql`${left} is distinct from ${right}`;
/** NULL-safe structural inequality of two JSON documents. */
export const jsonDistinctFrom = (left: Column | SQL, right: Column | SQL): SQL =>
  sql`${left} is distinct from ${right}`;
/** A text value for user-visible ordering; PostgreSQL keeps the database collation. */
export const textOrder = (value: Column | SQL): SQL => sql`${value}`;
/** Descending order with NULL values last. */
export const descNullsLast = (value: Column | SQL): SQL => sql`${value} desc nulls last`;
/** A NULL that unions with uuid or text columns. */
export const typedNull = (type: "uuid" | "text"): SQL => sql.raw(`null::${type}`);
/** The nth (1 or 2) delimited part of a text value; empty when absent. */
export const splitPart = (value: SQL, delimiter: string, part: 1 | 2): SQL =>
  sql`split_part(${value}, ${delimiter}, ${sql.raw(String(part))})`;
/** Whether a text value matches a regular expression (case sensitive). */
export const matchesPattern = (value: SQL, pattern: string): SQL => sql`(${value} ~ ${pattern})`;
/** A validated identifier text as the engine's UUID type. */
export const asUuid = (value: SQL): SQL => sql`(${value})::uuid`;
/** Whether the boolean expression is true for any row of the group. */
export const anyTrue = (value: SQL): SQL => sql`bool_or(${value})`;
/** JSON text in a text column as a JSON document, or NULL when it is not valid JSON. */
export const jsonFromText = (text: Column | SQL): SQL =>
  sql`(case when pg_input_is_valid(${text}, 'jsonb') then ${text}::jsonb else null end)`;
/**
 * A JSON document that may have been stored as a JSON-encoded string, decoded to the
 * document; invalid encoded strings become NULL instead of failing a cast.
 */
export const jsonDocument = (document: Column | SQL): SQL => sql`(case when jsonb_typeof(${document}) = 'string'
  then case when pg_input_is_valid(${document} #>> '{}', 'jsonb')
    then (${document} #>> '{}')::jsonb else null end
  else ${document} end)`;
/** The strings of a JSON or array column as one searchable text value. */
export const stringListText = (list: Column | SQL): SQL => sql`array_to_string(${list}, ' ')`;
/**
 * Whether a JSON object has a member whose value contains `field` and whose
 * `deadline` text is absent or not after `instant` (ISO-8601 text comparison).
 */
export const jsonObjectHasDueMember = (
  document: Column | SQL,
  field: string,
  deadline: string,
  instant: string,
): SQL => sql`exists (select 1 from jsonb_each(${document}) as part
  where part.value ? ${jsonKey(field)} and
    (part.value->>${jsonKey(deadline)} is null or part.value->>${jsonKey(deadline)} <= ${instant}))`;

/** Insert, or update the row matched by the single unique key `target`. */
export async function upsert<TTable extends PgTable>(
  executor: DatabaseExecutor,
  table: TTable,
  values: PgInsertValue<TTable>,
  conflict: { target: IndexColumn | IndexColumn[]; set: PgUpdateSetSource<TTable> },
): Promise<void> {
  await executor.insert(table).values(values).onConflictDoUpdate(conflict);
}

/** Inserts rows that do not collide with `target` (or any unique key); returns how many. */
export async function insertIgnoringDuplicates<TTable extends PgTable>(
  executor: DatabaseExecutor,
  table: TTable,
  rows: PgInsertValue<TTable>[],
  target?: IndexColumn[],
): Promise<number> {
  if (!rows.length) return 0;
  const inserted = await executor
    .insert(table)
    .values(rows)
    .onConflictDoNothing(target ? { target } : undefined)
    .returning();
  return inserted.length;
}

/** Projected columns of a returned row, keyed as in the projection. */
export type Projection = Record<string, AnyPgColumn>;
export type Projected<P extends Projection> = {
  [K in keyof P]: P[K]["_"]["notNull"] extends true
    ? P[K]["_"]["data"]
    : P[K]["_"]["data"] | null;
};
type Returned<TTable extends PgTable, P extends Projection | undefined> =
  P extends Projection ? Projected<P> : TTable["$inferSelect"];

/*
 * Drizzle cannot resolve its conditional RETURNING result type for a generic
 * table, so these helpers widen the awaited rows to unknown before naming them.
 */

/** Inserts rows and returns them as stored (or the projected columns). */
export async function insertReturning<TTable extends PgTable, P extends Projection | undefined = undefined>(
  executor: DatabaseExecutor,
  table: TTable,
  values: PgInsertValue<TTable> | PgInsertValue<TTable>[],
  projection?: P,
): Promise<Returned<TTable, P>[]> {
  const insert = executor.insert(table);
  const query = Array.isArray(values) ? insert.values(values) : insert.values(values);
  const rows: unknown = await (projection ? query.returning(projection) : query.returning());
  return rows as Returned<TTable, P>[];
}

/** Updates matching rows and returns them after the update (or the projected columns). */
export async function updateReturning<TTable extends PgTable, P extends Projection | undefined = undefined>(
  executor: DatabaseExecutor,
  table: TTable,
  set: PgUpdateSetSource<TTable>,
  where: SQL | undefined,
  projection?: P,
): Promise<Returned<TTable, P>[]> {
  const query = executor.update(table).set(set).where(where);
  const rows: unknown = await (projection ? query.returning(projection) : query.returning());
  return rows as Returned<TTable, P>[];
}

/** Deletes matching rows and returns them as they were (or the projected columns). */
export async function deleteReturning<TTable extends PgTable, P extends Projection | undefined = undefined>(
  executor: DatabaseExecutor,
  table: TTable,
  where: SQL | undefined,
  projection?: P,
): Promise<Returned<TTable, P>[]> {
  const query = executor.delete(table).where(where);
  const rows: unknown = await (projection ? query.returning(projection) : query.returning());
  return rows as Returned<TTable, P>[];
}

/**
 * Runs `work` holding a lock on `key` until the transaction ends. Without `wait`,
 * returns `{ acquired: false }` immediately when another transaction holds it.
 */
export async function withTransactionLock<T>(
  tx: DatabaseTransaction,
  key: string,
  wait: boolean,
  work: () => Promise<T>,
): Promise<{ acquired: false } | { acquired: true; value: T }> {
  if (wait) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  else {
    const locked = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) as acquired`,
    );
    if (!locked.rows[0]?.acquired) return { acquired: false };
  }
  return { acquired: true, value: await work() };
}

/** Locks the rows matching `condition` until the transaction ends. */
export async function lockRows(
  tx: DatabaseExecutor,
  table: PgTable,
  condition: SQL,
  strength: "share" | "update",
): Promise<void> {
  await tx.select({ locked: sql`1` }).from(table).where(condition).for(strength);
}

/** Rows changed by an update or delete that did not request returned rows. */
export const affectedRows = (result: { rowCount: number | null }): number =>
  result.rowCount ?? 0;

/** Rows of a raw query that uses only SQL both engines understand. */
export async function rawRows<T>(executor: DatabaseExecutor, query: SQL): Promise<T[]> {
  return (await executor.execute(query)).rows as T[];
}
