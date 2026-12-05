import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { Client } from "pg";
import { assertLocalDatabase } from "../../scripts/local_common.mjs";
import { applyDatabaseMigrations } from "../../scripts/database_migrations.mjs";

/**
 * A second local test database owned by the bootstrap role, so the migrator owns
 * neither the database nor TEMP, as on a hosted database. It is kept between runs
 * and migrated forward: DROP DATABASE forces an immediate checkpoint, which after the
 * rest of the critical suite took over a minute locally (every TRUNCATE leaves files
 * to sync). The test seeds its own synthetic rows each time. Only a database another
 * branch migrated (history this checkout does not have) is dropped and recreated.
 */
const database = "rotapress_reset_permissions";

/** Whether the database's applied migrations are the first ones of this checkout. */
async function historyMatches(target: string) {
  const journal = JSON.parse(
    await readFile("db/migrations/meta/_journal.json", "utf8"),
  ) as { entries: { when: number }[] };
  const client = new Client({ connectionString: target });
  await client.connect();
  try {
    const ledger = await client.query<{ present: boolean }>(
      "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present",
    );
    if (!ledger.rows[0]?.present) return true;
    const applied = await client.query<{ created_at: string }>(
      "SELECT created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at",
    );
    return applied.rows.every(
      (row, index) => row.created_at === String(journal.entries[index]?.when),
    );
  } finally {
    await client.end();
  }
}

/** Match hosted ownership without changing either existing project database. */
export async function withRestrictedResetDatabase(
  migrationUrl: string,
  run: (client: Client) => Promise<void>,
) {
  const source = assertLocalDatabase(migrationUrl, ["rotapress_test"]);
  if (source.username !== "rotapress_migrator")
    throw new Error("Reset regression requires the dedicated test migrator.");
  const services = parseEnv(await readFile(".local/services.env", "utf8"));
  const bootstrapPassword = services.POSTGRES_PASSWORD;
  if (typeof bootstrapPassword !== "string" || !/^[a-f0-9]{64}$/.test(bootstrapPassword))
    throw new Error("Local bootstrap configuration is required.");
  const bootstrapUrl = new URL(source);
  bootstrapUrl.pathname = "/postgres";
  bootstrapUrl.username = "rotapress_bootstrap";
  bootstrapUrl.password = bootstrapPassword;
  const bootstrap = new Client({ connectionString: bootstrapUrl.toString() });
  const target = new URL(source);
  target.pathname = `/${database}`;
  await bootstrap.connect();
  try {
    const existing = await bootstrap.query<{ owner: string }>(
      "SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1",
      [database],
    );
    // The database name is a constant: no caller-supplied SQL is interpolated.
    let create = existing.rowCount === 0;
    if (!create && existing.rows[0]?.owner !== "rotapress_bootstrap")
      throw new Error("The reset regression database has an unexpected owner.");
    if (!create && !(await historyMatches(target.toString()))) {
      await bootstrap.query(`DROP DATABASE ${database}`);
      create = true;
    }
    if (create)
      await bootstrap.query(`CREATE DATABASE ${database} OWNER rotapress_bootstrap`);
    await bootstrap.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await bootstrap.query(
      `GRANT CONNECT, CREATE ON DATABASE ${database} TO rotapress_migrator`,
    );
  } finally {
    await bootstrap.end();
  }
  await applyDatabaseMigrations(target.toString());
  const restricted = new Client({ connectionString: target.toString() });
  await restricted.connect();
  try {
    await run(restricted);
  } finally {
    await restricted.end();
  }
}
