import { eq, sql, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transactionLock } from "../../db/mariadb/schema/locks";
import {
  createDatabase,
  jsonFlag,
  jsonText,
  rawRows,
  textOrder,
  type Database,
  type DatabaseHandle,
} from "../../src/infrastructure/database/mariadb/engine";
import { mariaDbTargets } from "./harness";

/* Dialect helpers must read stored values and order text as the PostgreSQL helpers do. */

let handle: DatabaseHandle;
let db: Database;

const document = (value: unknown): SQL => sql`${JSON.stringify(value)}`;
async function read<T>(expression: SQL<T>): Promise<T> {
  // Any single fixed row works as the FROM clause for a scalar expression.
  const [row] = await db
    .select({ value: expression })
    .from(transactionLock)
    .where(eq(transactionLock.slot, 0));
  return row!.value;
}

beforeAll(async () => {
  handle = createDatabase((await mariaDbTargets()).runtime, 2);
  db = handle.db;
});

afterAll(async () => {
  await handle?.close();
});

describe("M05 MariaDB dialect helpers match the PostgreSQL helpers", () => {
  it("reads a JSON boolean flag as PostgreSQL ->> text does", async () => {
    expect(await read(jsonFlag(document({ root: { props: { demonstration: true } } }), "root", "props", "demonstration"))).toBe(true);
    expect(await read(jsonFlag(document({ a: { b: false } }), "a", "b"))).toBe(false);
    expect(await read(jsonFlag(document({ a: { b: "true" } }), "a", "b"))).toBe(true);
    expect(await read(jsonFlag(document({ a: { b: null } }), "a", "b"))).toBe(false);
    expect(await read(jsonFlag(document({ a: {} }), "a", "b"))).toBe(false);
  });

  it("reads scalar JSON text and NULL for missing or null values", async () => {
    expect(await read(jsonText(document({ title: "Fictional \"quoted\" title" }), "title"))).toBe(
      'Fictional "quoted" title',
    );
    expect(await read(jsonText(document({ title: null }), "title"))).toBeNull();
    expect(await read(jsonText(document({}), "title"))).toBeNull();
  });

  it("orders user-visible text linguistically while comparisons stay exact", async () => {
    const words = ["banana", "Zebra", "éclair", "apple pie", "Apple"];
    const values = sql.join(words.map((word) => sql`select ${word} as word`), sql` union all `);
    const ordered = await rawRows<{ word: string }>(
      db,
      sql`select word from (${values}) as words order by ${textOrder(sql`word`)}, word`,
    );
    expect(ordered.map((row) => row.word)).toEqual(["Apple", "apple pie", "banana", "éclair", "Zebra"]);
    const [exact] = await rawRows<{ same: number }>(db, sql`select ('Apple' = 'apple') as same`);
    expect(Number(exact?.same)).toBe(0);
  });
});
