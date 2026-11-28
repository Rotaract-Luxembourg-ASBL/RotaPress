import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connection } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  applyMariaDbMigrations,
  declaredTriggers,
  defaultMariaDbMigrations,
  mariaDbSchemaIsCurrent,
  readMariaDbMigrations,
} from "../../scripts/mariadb/migrations.mjs";
import { verifyMariaDbSchema } from "../../scripts/mariadb/schema_check.mjs";
import {
  emptyDatabase,
  mariaDbTargets,
  openSession,
  rows,
  type MariaDbTargets,
} from "./harness";

let targets: MariaDbTargets;
let migrator: Connection;
const migrations = readMariaDbMigrations();
const tags = migrations.map((migration) => migration.tag);

type LedgerRow = { tag: string; state: string; completed: number };
const ledger = () =>
  rows<LedgerRow>(migrator, "SELECT tag, state, completed FROM rotapress_migration ORDER BY position");

function interruptAt(tag: string, index: number, phase: "before" | "after") {
  return (step: { tag: string; index: number; phase: string }) => {
    if (step.tag === tag && step.index === index && step.phase === phase)
      throw new Error("Simulated process interruption.");
  };
}

beforeAll(async () => {
  targets = await mariaDbTargets();
  migrator = await openSession(targets.rehearsalMigrator);
});

beforeEach(async () => {
  await emptyDatabase(migrator);
});

afterAll(async () => {
  await migrator?.end();
});

describe("M01 MariaDB forward migrations on real MariaDB 11.4", () => {
  it("installs fresh, verifies the exact schema and replays as a no-op", async () => {
    expect(await applyMariaDbMigrations(targets.rehearsalMigrator)).toEqual(tags);
    expect(await applyMariaDbMigrations(targets.rehearsalMigrator)).toEqual([]);
    expect(await mariaDbSchemaIsCurrent(migrator)).toBe(true);
    expect((await ledger()).every((row) => row.state === "applied")).toBe(true);
    const [schema] = await rows<{ collation: string }>(
      migrator,
      "SELECT DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()",
    );
    expect(schema?.collation).toBe("utf8mb4_nopad_bin");
  });

  // Table, foreign key, index and trigger statements each commit implicitly.
  it.each([
    ["0000_foundation", 0, "after"],
    ["0000_foundation", 11, "after"],
    ["0000_foundation", 21, "after"],
    ["0000_foundation", 21, "before"],
    ["0001_protected_records", 2, "after"],
    ["0001_protected_records", 8, "before"],
  ] as const)("resumes after interruption at %s statement %i (%s)", async (tag, index, phase) => {
    await expect(
      applyMariaDbMigrations(targets.rehearsalMigrator, { interrupt: interruptAt(tag, index, phase) }),
    ).rejects.toThrow("Simulated process interruption.");
    expect(await mariaDbSchemaIsCurrent(migrator)).toBe(false);
    const interrupted = (await ledger()).find((row) => row.tag === tag);
    expect(interrupted).toMatchObject({ state: "applying", completed: index });
    const resumed = await applyMariaDbMigrations(targets.rehearsalMigrator);
    expect(resumed).toEqual(tags.slice(tags.indexOf(tag)));
    expect(await mariaDbSchemaIsCurrent(migrator)).toBe(true);
  });

  it("refuses changed history and databases migrated by a newer release", async () => {
    await applyMariaDbMigrations(targets.rehearsalMigrator);
    await migrator.query("UPDATE rotapress_migration SET checksum = REPEAT('0', 64) WHERE position = 0");
    await expect(applyMariaDbMigrations(targets.rehearsalMigrator)).rejects.toThrow("forward-only");
    expect(await mariaDbSchemaIsCurrent(migrator)).toBe(false);
    await migrator.query(
      "UPDATE rotapress_migration SET checksum = ? WHERE position = 0", [migrations[0]!.checksum]);
    await migrator.query(
      `INSERT INTO rotapress_migration (tag, position, checksum, statement_count, completed, state, started_at)
       VALUES ('9999_future', 99, REPEAT('f', 64), 0, 0, 'applied', UTC_TIMESTAMP(3))`);
    await expect(applyMariaDbMigrations(targets.rehearsalMigrator)).rejects.toThrow("newer RotaPress release");
  });

  it("serializes concurrent migrators so the history applies exactly once", async () => {
    const results = await Promise.all([
      applyMariaDbMigrations(targets.rehearsalMigrator),
      applyMariaDbMigrations(targets.rehearsalMigrator),
    ]);
    expect(results.flat().sort()).toEqual([...tags].sort());
    expect(await ledger()).toHaveLength(tags.length);
  });

  it("detects schema drift that a forward migration did not declare", async () => {
    await applyMariaDbMigrations(targets.rehearsalMigrator);
    const latest = migrations.at(-1)!;
    const triggers = declaredTriggers(migrations);
    expect(await verifyMariaDbSchema(migrator, latest.snapshot, triggers)).toEqual([]);
    await migrator.query("ALTER TABLE organization ADD COLUMN drift int NULL");
    await migrator.query("ALTER TABLE `user` MODIFY email varchar(320) COLLATE utf8mb4_general_ci NOT NULL");
    await migrator.query("DROP TRIGGER audit_entry_delete_guard");
    const problems = await verifyMariaDbSchema(migrator, latest.snapshot, triggers);
    expect(problems).toEqual(expect.arrayContaining([
      "unexpected column organization.drift",
      "user.email uses collation utf8mb4_general_ci",
      "missing trigger audit_entry_delete_guard",
    ]));
  });

  it("computes the same history on Windows (CRLF) and Linux (LF) checkouts", async () => {
    const copy = await mkdtemp(join(tmpdir(), "rotapress-crlf-"));
    try {
      await cp(defaultMariaDbMigrations, copy, { recursive: true });
      for (const migration of migrations) {
        const file = join(copy, `${migration.tag}.sql`);
        await writeFile(file, (await readFile(file, "utf8")).replaceAll("\n", "\r\n"));
      }
      const converted = readMariaDbMigrations(copy);
      expect(converted.map((migration) => migration.checksum))
        .toEqual(migrations.map((migration) => migration.checksum));
      expect(converted.map((migration) => migration.statements))
        .toEqual(migrations.map((migration) => migration.statements));
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  });

  it("requires the dedicated migrator account", async () => {
    await expect(applyMariaDbMigrations(targets.rehearsalRuntime)).rejects.toThrow("dedicated RotaPress migrator");
  });
});
