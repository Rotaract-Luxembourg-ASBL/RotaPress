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
 * to sync). The test seeds its own synthetic rows each time.
 */
const database = "rotapress_reset_permissions";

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
    if (existing.rowCount === 0)
      await bootstrap.query(`CREATE DATABASE ${database} OWNER rotapress_bootstrap`);
    else if (existing.rows[0]?.owner !== "rotapress_bootstrap")
      throw new Error("The reset regression database has an unexpected owner.");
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
