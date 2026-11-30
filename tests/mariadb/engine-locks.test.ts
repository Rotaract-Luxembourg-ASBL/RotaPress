import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Connection } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { organization } from "../../db/mariadb/schema/club";
import { transactionLockSlots } from "../../db/mariadb/schema/locks";
import {
  createDatabase,
  lockRows,
  withTransactionLock,
  type Database,
  type DatabaseHandle,
} from "../../src/infrastructure/database/mariadb/engine";
import { defaultClubProfile } from "../../src/core/organization/club_profile";
import { mariaDbTargets, openSession, resetFoundation, rows } from "./harness";

let migrator: Connection;
let runtime: Connection;
let handle: DatabaseHandle;
let db: Database;

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};
const pause = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function organizationRow() {
  const id = randomUUID();
  await db.insert(organization).values({ id, name: "Fictional Club", profile: defaultClubProfile });
  return id;
}

beforeAll(async () => {
  const targets = await mariaDbTargets();
  migrator = await openSession(targets.migrator);
  runtime = await openSession(targets.runtime);
  handle = createDatabase(targets.runtime, 4);
  db = handle.db;
});

beforeEach(async () => {
  await resetFoundation(migrator);
});

afterAll(async () => {
  await Promise.all([migrator?.end(), runtime?.end(), handle?.close()]);
});

describe("M04 MariaDB transaction locks match PostgreSQL transaction advisory locks", () => {
  it("holds a keyed lock until the transaction ends, not only while its work runs", async () => {
    const key = `synthetic-lock:${randomUUID()}`;
    const window = gate();
    const commit = gate();
    const first = db.transaction(async (tx) => {
      expect(await withTransactionLock(tx, key, true, async () => "held")).toEqual({
        acquired: true,
        value: "held",
      });
      window.open();
      await commit.opened;
    });
    await window.opened;
    expect(
      await db.transaction((tx) => withTransactionLock(tx, key, false, async () => "early")),
    ).toEqual({ acquired: false });
    commit.open();
    await first;
    expect(
      await db.transaction((tx) => withTransactionLock(tx, key, false, async () => "after")),
    ).toEqual({ acquired: true, value: "after" });
  });

  it("lets a waiting transaction continue only after the holder's writes commit", async () => {
    const key = `synthetic-lock:${randomUUID()}`;
    const id = randomUUID();
    const window = gate();
    const commit = gate();
    const first = db.transaction(async (tx) => {
      await withTransactionLock(tx, key, true, async () => {
        await tx.insert(organization).values({ id, name: "Fictional Club", profile: defaultClubProfile });
      });
      window.open();
      await commit.opened;
    });
    await window.opened;
    const second = db.transaction((tx) =>
      withTransactionLock(tx, key, true, async () =>
        (await tx.select({ id: organization.id }).from(organization).where(eq(organization.id, id))).length,
      ),
    );
    await pause(250);
    commit.open();
    await first;
    expect(await second).toEqual({ acquired: true, value: 1 });
  });

  it("keeps the fixed lock rows away from the runtime account", async () => {
    const [count] = await rows<{ total: number }>(runtime, "SELECT COUNT(*) AS total FROM transaction_lock");
    expect(Number(count?.total)).toBe(transactionLockSlots);
    for (const statement of [
      "DELETE FROM transaction_lock WHERE slot = 0",
      "UPDATE transaction_lock SET slot = 4000 WHERE slot = 1",
      "INSERT INTO transaction_lock (slot) VALUES (4001)",
    ])
      await expect(runtime.query(statement)).rejects.toMatchObject({ errno: 1142 });
  });

  it("takes shared row locks that admit readers and refuse a concurrent writer", async () => {
    const id = await organizationRow();
    const window = gate();
    const release = gate();
    const reader = db.transaction(async (tx) => {
      await lockRows(tx, organization, eq(organization.id, id), "share");
      window.open();
      await release.opened;
    });
    await window.opened;
    await db.transaction((tx) => lockRows(tx, organization, eq(organization.id, id), "share"));
    await expect(
      db.transaction((tx) =>
        tx.select({ id: organization.id }).from(organization).where(eq(organization.id, id))
          .for("update", { noWait: true }),
      ),
    ).rejects.toMatchObject({ cause: { errno: 1205 } });
    release.open();
    await reader;
    await db.transaction((tx) => lockRows(tx, organization, eq(organization.id, id), "update"));
  });
});
