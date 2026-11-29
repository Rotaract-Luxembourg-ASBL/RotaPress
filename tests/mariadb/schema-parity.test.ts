import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import { getTableConfig as mysqlConfig, MySqlTable } from "drizzle-orm/mysql-core";
import { getTableConfig as pgConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as mariaDbSchema from "../../db/mariadb/schema";
import * as postgresSchema from "../../db/schema";

/*
 * Structural parity of the two Drizzle schema trees. Shared services compile against
 * whichever tree the build selects, so every table must expose the same property
 * names, nullability, insert defaults, enum values, keys and constraints. MariaDB
 * adds persistent generated columns for PostgreSQL partial unique indexes, and keeps
 * in its schema the pointer foreign keys PostgreSQL installs in reviewed SQL.
 */

// PostgreSQL adds these composite publication pointers in reviewed migrations.
const sqlOnlyPostgresForeignKeys = new Set([
  "cms_variant_draft_revision_scope",
  "cms_variant_published_revision_scope",
  "form_published_version_scope",
  "media_album_draft_revision_scope",
  "media_album_published_revision_scope",
  "package_published_revision_scope",
  "prize_published_revision_scope",
]);

// MariaDB-only infrastructure standing in for PostgreSQL features it lacks.
const mariaDbOnlyTables = new Set(["transaction_lock"]);

const pgSqlType: Record<string, string[]> = {
  PgUUID: ["MySqlVarChar"],
  PgText: ["MySqlVarChar", "MySqlLongText", "MySqlText"],
  PgInteger: ["MySqlInt"],
  PgSmallInt: ["MySqlSmallInt"],
  PgBigInt53: ["MySqlBigInt53"],
  PgBoolean: ["MySqlBoolean"],
  PgTimestamp: ["MySqlDateTime"],
  PgJsonb: ["MySqlCustomColumn"],
  PgArray: ["MySqlCustomColumn"],
};

function tables<T extends Table>(
  schema: Record<string, unknown>,
  accepts: (value: unknown) => value is T,
) {
  return new Map(
    Object.entries(schema)
      .filter((entry): entry is [string, T] => accepts(entry[1]))
      .map(([key, table]) => [getTableName(table), { key, table }]),
  );
}

const postgres = tables(postgresSchema, (value): value is PgTable => is(value, PgTable));
const mariaDb = tables(mariaDbSchema, (value): value is MySqlTable => is(value, MySqlTable));
for (const name of mariaDbOnlyTables) mariaDb.delete(name);

type ForeignKeyShape = { name: string; shape: string };
const foreignKeyShape = (
  name: string,
  from: string[],
  to: string,
  toColumns: string[],
  onDelete: string | undefined,
  onUpdate: string | undefined,
): ForeignKeyShape => ({
  name,
  shape: `${from.join(",")}->${to}(${toColumns.join(",")}) delete:${onDelete ?? "no action"} update:${onUpdate ?? "no action"}`,
});

describe("MariaDB schema parity", () => {
  it("defines every PostgreSQL table under the same export name", () => {
    expect([...mariaDb.keys()].sort()).toEqual([...postgres.keys()].sort());
    for (const [name, { key }] of postgres) expect(mariaDb.get(name)?.key, name).toBe(key);
  });

  for (const [name, { table: pg }] of postgres) {
    it(`matches ${name}`, () => {
      const maria = mariaDb.get(name)!.table;
      const pgColumns = getTableColumns(pg);
      const mariaColumns = Object.fromEntries(
        Object.entries(getTableColumns(maria)).filter(([, column]) => !column.generated),
      );
      expect(Object.keys(mariaColumns).sort(), "property names").toEqual(Object.keys(pgColumns).sort());
      for (const [key, column] of Object.entries(pgColumns)) {
        const other = mariaColumns[key]!;
        const label = `${name}.${column.name}`;
        expect(other.name, label).toBe(column.name);
        expect(other.notNull, `${label} nullability`).toBe(column.notNull);
        expect(other.hasDefault, `${label} insert default`).toBe(column.hasDefault);
        expect(other.enumValues ?? null, `${label} values`).toEqual(column.enumValues ?? null);
        expect(pgSqlType[column.columnType], `${label} type ${column.columnType}`).toContain(other.columnType);
      }
      const pgConfigValue = pgConfig(pg);
      const mariaConfigValue = mysqlConfig(maria);
      const generated = new Set(
        Object.values(getTableColumns(maria)).filter((column) => column.generated).map((column) => column.name),
      );
      const keyColumns = (config: { primaryKeys: { columns: { name: string }[] }[]; columns: { name: string; primary: boolean }[] }) =>
        (config.primaryKeys[0]?.columns ?? config.columns.filter((column) => column.primary)).map((column) => column.name);
      expect(keyColumns(mariaConfigValue), "primary key").toEqual(keyColumns(pgConfigValue));

      const pgUnique = new Map<string, string>();
      for (const unique of pgConfigValue.uniqueConstraints)
        pgUnique.set(String(unique.getName()), unique.columns.map((column) => column.name).join(","));
      for (const column of pgConfigValue.columns)
        if (column.isUnique) pgUnique.set(column.uniqueName ?? `${name}_${column.name}_unique`, column.name);
      const pgIndexes = new Map(pgConfigValue.indexes.map((index) => [String(index.config.name), index.config]));
      const mariaUnique = new Map<string, string>();
      for (const unique of mariaConfigValue.uniqueConstraints)
        mariaUnique.set(String(unique.getName()), unique.columns.map((column) => column.name).join(","));
      for (const column of mariaConfigValue.columns)
        if (column.isUnique) mariaUnique.set(column.uniqueName ?? `${name}_${column.name}_unique`, column.name);
      const mariaIndexes = new Map(mariaConfigValue.indexes.map((index) => [String(index.config.name), index.config]));
      expect([...mariaUnique.keys()].sort(), "unique constraints").toEqual([...pgUnique.keys()].sort());
      for (const [constraint, columns] of pgUnique) expect(mariaUnique.get(constraint), constraint).toBe(columns);
      expect([...mariaIndexes.keys()].sort(), "indexes").toEqual([...pgIndexes.keys()].sort());
      for (const [indexName, config] of pgIndexes) {
        const other = mariaIndexes.get(indexName)!;
        expect(other.unique, `${indexName} uniqueness`).toBe(config.unique);
        const columns = (list: unknown[]) => list.map((column) => (column as { name: string }).name);
        // A partial index keeps its name; generated columns carry the PostgreSQL predicate.
        if (!config.where) expect(columns(other.columns), indexName).toEqual(columns(config.columns));
        else if (config.unique)
          expect(columns(other.columns).some((column) => generated.has(column) || column === "guest_id" || column === "creation_request_id"), indexName).toBe(true);
      }

      const pgForeignKeys = pgConfigValue.foreignKeys.map((key) => {
        const reference = key.reference();
        return foreignKeyShape(key.getName(), reference.columns.map((c) => c.name), getTableName(reference.foreignTable),
          reference.foreignColumns.map((c) => c.name), key.onDelete, key.onUpdate);
      });
      const mariaForeignKeys = mariaConfigValue.foreignKeys
        .map((key) => {
          const reference = key.reference();
          return foreignKeyShape(key.getName(), reference.columns.map((c) => c.name), getTableName(reference.foreignTable),
            reference.foreignColumns.map((c) => c.name), key.onDelete, key.onUpdate);
        })
        .filter((key) => !sqlOnlyPostgresForeignKeys.has(key.name));
      expect(mariaForeignKeys.map((key) => key.shape).sort(), "foreign keys").toEqual(
        pgForeignKeys.map((key) => key.shape).sort(),
      );
      for (const key of mariaForeignKeys) expect(key.name.length, key.name).toBeLessThanOrEqual(64);
      expect(mariaConfigValue.checks.map((check) => check.name).sort(), "checks").toEqual(
        pgConfigValue.checks.map((check) => check.name).sort(),
      );
    });
  }
});
