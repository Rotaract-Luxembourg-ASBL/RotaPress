import { resolve } from "node:path";
import { local, readEnv } from "../local_common.mjs";
import { assertLocalMariaDb, migratedMariaDbDatabases, redactMariaDb } from "./local.mjs";
import { applyMariaDbMigrations } from "./migrations.mjs";

// Local entry point; hosted installers validate their own target before migrating.
try {
  const targets = readEnv(resolve(local, "mariadb-targets.env"));
  const connection = process.argv.includes("--test")
    ? targets.MARIADB_TEST_MIGRATION_DATABASE_URL
    : targets.MARIADB_MIGRATION_DATABASE_URL;
  const target = assertLocalMariaDb(connection, migratedMariaDbDatabases);
  const applied = await applyMariaDbMigrations(connection);
  console.log(`MariaDB ${target.pathname.slice(1)}: ${applied.length} reviewed migration(s) applied.`);
} catch (error) {
  console.error(redactMariaDb(error));
  process.exitCode = 1;
}
