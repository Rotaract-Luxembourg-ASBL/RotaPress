import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Connection } from "mysql2/promise";
import { createPool, type Pool } from "mysql2";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { user } from "../../db/mariadb/schema/auth";
import { contentGeneration } from "../../db/mariadb/schema/content-generation";
import { organization } from "../../db/mariadb/schema/club";
import { configureMariaDbSession, mariaDbConnectionOptions } from "../../db/mariadb/connection.mjs";
import {
  configurePoolSessions,
  createMariaDbDatabase,
  type MariaDbDatabase,
} from "../../src/infrastructure/database/mariadb/client";
import { defaultClubProfile } from "../../src/core/organization/club_profile";
import {
  mariaDbTargets,
  openSession,
  resetFoundation,
  rows,
  uuidV4,
} from "./harness";

let runtime: Connection;
let migrator: Connection;
let pool: Pool;
let db: MariaDbDatabase;
const denied = { errno: 1142 };

async function organizationRow() {
  const id = randomUUID();
  await db.insert(organization).values({ id, name: "Fictional Club", profile: defaultClubProfile });
  return id;
}

beforeAll(async () => {
  const targets = await mariaDbTargets();
  runtime = await openSession(targets.runtime);
  migrator = await openSession(targets.migrator);
  ({ db, pool } = createMariaDbDatabase(targets.runtime, 3));
});

beforeEach(async () => {
  await resetFoundation(migrator);
});

afterAll(async () => {
  await Promise.all([runtime?.end(), migrator?.end()]);
  await new Promise((done) => pool?.end(done));
});

describe("M02 restricted MariaDB runtime account with database-level grants", () => {
  it("fails checkout and replaces a connection if its session settings fail", async () => {
    const { runtime: url } = await mariaDbTargets();
    const testPool = createPool({ ...mariaDbConnectionOptions(url), connectionLimit: 1 });
    let opened = 0;
    configurePoolSessions(testPool, async (connection) => {
      opened += 1;
      if (opened === 1) throw new Error("Synthetic session initialization failure");
      await configureMariaDbSession(connection.promise());
    });
    const promisePool = testPool.promise();
    try {
      await expect(promisePool.query("SELECT 1")).rejects.toThrow("session settings could not be applied");
      const [result] = await promisePool.query("SELECT @@session.time_zone AS timezone");
      expect(result).toEqual([{ timezone: "+00:00" }]);
      await promisePool.query("SELECT 1");
      expect(opened).toBe(2);
    } finally {
      await promisePool.end();
    }
  });

  it("holds only data privileges and cannot change schema, triggers or history", async () => {
    const grants = await rows<Record<string, string>>(runtime, "SHOW GRANTS FOR CURRENT_USER()");
    const databaseGrant = grants.map((row) => Object.values(row)[0]).find((grant) => grant?.includes("`rotapress_test`"));
    expect(databaseGrant).toMatch(/^GRANT SELECT, INSERT, UPDATE, DELETE ON `rotapress_test`\.\*/u);
    for (const statement of [
      "CREATE TABLE intruder (id int)",
      "ALTER TABLE organization ADD COLUMN intruder int",
      "DROP TABLE audit_entry",
      "TRUNCATE TABLE audit_entry",
      "DROP TRIGGER audit_entry_delete_guard",
      "CREATE TRIGGER intruder BEFORE INSERT ON audit_entry FOR EACH ROW SET NEW.action = 'x'",
      "UPDATE rotapress_migration SET state = 'applying'",
      "INSERT INTO installation (id, nominated_email) VALUES (1, 'intruder@example.test')",
    ])
      await expect(runtime.query(statement), statement).rejects.toMatchObject(denied);
  });

  it("protects audit, recovery and generation history while ordinary writes and maintenance work", async () => {
    const organizationId = await organizationRow();
    const userId = randomUUID();
    await runtime.query("INSERT INTO `user` (id, name, email) VALUES (?, 'Synthetic', ?)", [userId, `${userId}@example.test`]);
    await runtime.query(
      "INSERT INTO audit_entry (id, organization_id, actor_user_id, action) VALUES (?, ?, ?, 'synthetic.check')",
      [randomUUID(), organizationId, userId]);
    await expect(runtime.query("UPDATE audit_entry SET action = 'rewritten'")).rejects.toMatchObject(denied);
    await expect(runtime.query("DELETE FROM audit_entry")).rejects.toMatchObject(denied);
    await expect(runtime.query(
      "INSERT INTO owner_recovery (id, organization_id, user_id, nominated_email, claim_hash, expires_at) VALUES (?, ?, ?, 'x@example.test', ?, UTC_TIMESTAMP(3))",
      [randomUUID(), organizationId, userId, randomUUID()],
    )).rejects.toMatchObject(denied);
    await expect(runtime.query("UPDATE content_generation SET reset_at = UTC_TIMESTAMP(3)")).rejects.toMatchObject(denied);
    await expect(runtime.query("DELETE FROM content_generation")).rejects.toMatchObject(denied);
    // The reviewed maintenance path runs as the migrator, the definer of each guard.
    await migrator.query("UPDATE content_generation SET reset_at = UTC_TIMESTAMP(3)");
    await migrator.query(
      "INSERT INTO installation (id, nominated_email) VALUES (1, 'owner@example.test')");
    await runtime.query("UPDATE installation SET claim_hash = NULL WHERE id = 1");
    await expect(runtime.query("DELETE FROM installation")).rejects.toMatchObject(denied);
    expect(await rows(runtime, "SELECT id FROM audit_entry")).toHaveLength(1);
  });
});

describe("M03 MariaDB value mapping parity", () => {
  it("applies the shared session policy to pooled runtime connections", async () => {
    const [result] = await pool.promise().query(
      "SELECT @@session.time_zone AS tz, @@session.sql_mode AS mode, @@session.tx_isolation AS isolation, @@session.collation_connection AS collation",
    );
    const [session] = result as Record<string, string>[];
    expect(session).toMatchObject({ tz: "+00:00", isolation: "READ-COMMITTED", collation: "utf8mb4_nopad_bin" });
    expect(session?.mode).toContain("STRICT_ALL_TABLES");
  });

  it("round-trips JSON, UTF-8, booleans, UUIDs and UTC instants exactly", async () => {
    const profile = { ...defaultClubProfile, nested: { list: [1, "deux", null], emoji: "🎉 Lëtzebuerg" } };
    const id = randomUUID();
    await db.insert(organization).values({ id, name: "Club 🎉 Ünïcode", profile, staffLogin: { mode: null } });
    const [saved] = await db.select().from(organization).where(eq(organization.id, id));
    expect(saved).toMatchObject({ name: "Club 🎉 Ünïcode", profile, staffLogin: { mode: null } });
    const [generation] = await db.select().from(contentGeneration).where(eq(contentGeneration.organizationId, id));
    expect(generation?.generation).toMatch(uuidV4);
    const instant = new Date("2031-03-30T01:59:59.987Z");
    const userId = randomUUID();
    await db.insert(user).values({ id: userId, name: "Synthetic", email: `${userId}@example.test`, emailVerified: true, createdAt: instant });
    const [created] = await db.select().from(user).where(eq(user.id, userId));
    expect(created?.createdAt.toISOString()).toBe(instant.toISOString());
    expect(created?.emailVerified).toBe(true);
    const [stored] = await rows<{ value: string }>(migrator,
      "SELECT DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.%f') AS value FROM `user` WHERE id = ?", [userId]);
    expect(stored?.value).toBe("2031-03-30T01:59:59.987000");
    // DATETIME stays valid past the 2038 limit of MariaDB 11.4 TIMESTAMP.
    const distant = new Date("2099-12-31T23:59:59.999Z");
    await db.update(user).set({ updatedAt: distant }).where(eq(user.id, userId));
    const [later] = await db.select().from(user).where(eq(user.id, userId));
    expect(later?.updatedAt.toISOString()).toBe(distant.toISOString());
  });

  it("compares tokens and emails exactly: case, accents and trailing spaces differ", async () => {
    await db.insert(user).values([
      { id: randomUUID(), name: "A", email: "Case@Example.test" },
      { id: randomUUID(), name: "B", email: "case@example.test" },
      { id: randomUUID(), name: "C", email: "resume@example.test" },
    ]);
    for (const probe of ["CASE@EXAMPLE.TEST", "Case@Example.test ", "résumé@example.test"])
      expect(await db.select().from(user).where(eq(user.email, probe)), probe).toHaveLength(0);
    expect(await db.select().from(user).where(eq(user.email, "Case@Example.test"))).toHaveLength(1);
    await expect(db.insert(user).values({ id: randomUUID(), name: "D", email: "resume@example.test" }))
      .rejects.toThrow();
  });
});
