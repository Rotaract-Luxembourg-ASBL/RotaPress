import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { local, readEnv, writeEnv } from "../local_common.mjs";
import {
  localMariaDbUrl,
  mariaDbCompose,
  mariaDbDatabases,
  mariaDbPort,
  mariaDbSecretsPath,
  mariaDbServicesPath,
  migratedMariaDbDatabases,
  redactMariaDb,
  runtimeGrants,
} from "./local.mjs";
import { applyMariaDbMigrations } from "./migrations.mjs";

/*
 * Starts the opt-in local MariaDB 11.4 service, provisions cPanel-shaped accounts
 * and applies reviewed migrations. Existing data and credentials are preserved.
 */

const hex = () => randomBytes(32).toString("hex");

function secrets() {
  if (existsSync(mariaDbSecretsPath)) return readEnv(mariaDbSecretsPath);
  const values = {
    MARIADB_ROOT_PASSWORD: hex(),
    MARIADB_MIGRATOR_PASSWORD: hex(),
    MARIADB_RUNTIME_PASSWORD: hex(),
  };
  writeEnv(mariaDbSecretsPath, values);
  return values;
}

function writeTargets(values) {
  const migrator = (database) =>
    localMariaDbUrl("rotapress_migrator", values.MARIADB_MIGRATOR_PASSWORD, database);
  const runtime = (database) =>
    localMariaDbUrl("rotapress_app", values.MARIADB_RUNTIME_PASSWORD, database);
  writeEnv(resolve(local, "mariadb-targets.env"), {
    MARIADB_DATABASE_URL: runtime("rotapress"),
    MARIADB_MIGRATION_DATABASE_URL: migrator("rotapress"),
    MARIADB_TEST_DATABASE_URL: runtime("rotapress_test"),
    MARIADB_TEST_MIGRATION_DATABASE_URL: migrator("rotapress_test"),
    MARIADB_REHEARSAL_DATABASE_URL: runtime("rotapress_rehearsal"),
    MARIADB_REHEARSAL_MIGRATION_DATABASE_URL: migrator("rotapress_rehearsal"),
  });
}

async function provision(values) {
  for (const value of Object.values(values))
    if (!/^[a-f0-9]{64}$/u.test(value)) throw new Error("Malformed generated local MariaDB credential.");
  const admin = await mysql.createConnection({
    host: "127.0.0.1",
    port: mariaDbPort,
    user: "root",
    password: values.MARIADB_ROOT_PASSWORD,
    connectTimeout: 5000,
  });
  try {
    // Identifiers are fixed and passwords are generated hex, never caller-supplied SQL.
    for (const [user, password] of [
      ["rotapress_migrator", values.MARIADB_MIGRATOR_PASSWORD],
      ["rotapress_app", values.MARIADB_RUNTIME_PASSWORD],
    ])
      await admin.query(`CREATE USER IF NOT EXISTS '${user}'@'%' IDENTIFIED BY '${password}'`);
    for (const database of mariaDbDatabases) {
      // Like cPanel, create with server defaults; the migrator enforces the collation.
      await admin.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
      await admin.query(`GRANT ALL PRIVILEGES ON \`${database}\`.* TO 'rotapress_migrator'@'%'`);
      await admin.query(`GRANT ${runtimeGrants} ON \`${database}\`.* TO 'rotapress_app'@'%'`);
    }
  } finally {
    await admin.end();
  }
}

async function main() {
  if (!existsSync(resolve(local, "services.env")))
    throw new Error("Run node scripts/pnpm.mjs setup first; MariaDB joins the existing local services.");
  const values = secrets();
  writeEnv(mariaDbServicesPath, { MARIADB_ROOT_PASSWORD: values.MARIADB_ROOT_PASSWORD });
  writeTargets(values);
  if (process.argv.includes("--stop")) {
    mariaDbCompose(["stop", "mariadb"]);
    return;
  }
  mariaDbCompose(["up", "--detach", "--wait", "--wait-timeout", "120", "mariadb"]);
  await provision(values);
  for (const database of migratedMariaDbDatabases) {
    const applied = await applyMariaDbMigrations(
      localMariaDbUrl("rotapress_migrator", values.MARIADB_MIGRATOR_PASSWORD, database));
    console.log(`MariaDB ${database}: ${applied.length} reviewed migration(s) applied.`);
  }
  console.log("Local MariaDB is ready on 127.0.0.1. Runtime account has data access only.");
}

try {
  await main();
} catch (error) {
  console.error(redactMariaDb(error));
  process.exitCode = 1;
}
