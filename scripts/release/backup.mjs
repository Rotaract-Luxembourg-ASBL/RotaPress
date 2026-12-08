import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import mysql from "mysql2/promise";
import {
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { applyMariaDbMigrations, readMariaDbMigrations } from "../mariadb/migrations.mjs";
import { backupFormat as format, uploadNamePattern as uploadKey } from "./backup_archive.mjs";
import { cronConfig, ensurePrivateDirectory, envText, readSettings, settingsPath, writePrivate } from "./settings.mjs";

/*
 * Backup and restore of a MariaDB installation: every table's rows from one
 * consistent snapshot, the private uploads and the keys (settings). A restore goes
 * into an empty database: it migrates to the backup's schema, loads the rows as the
 * installer account, then applies this release's newer migrations.
 */

// The migration ledger and fixed lock rows belong to the schema, not the club.
const schemaTables = new Set(["rotapress_migration", "transaction_lock"]);
const settingsNames = ["rotapress.env", "migrator.env", "cron.curl"];

const digest = () => createHash("sha256");
const fileDigest = (path) => digest().update(readFileSync(path)).digest("hex");

async function open(url) {
  const connection = await mysql.createConnection({
    ...mariaDbConnectionOptions(url),
    // Exact text round trips: no Date or float conversion of stored values.
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  await configureMariaDbSession(connection);
  return connection;
}
const rows = async (connection, sql, values = []) => (await connection.query(sql, values))[0];
// The driver parses MariaDB JSON columns; a backup keeps their JSON text so a
// restore inserts exactly what was stored. Binary values are tagged base64.
const encode = (value) =>
  Buffer.isBuffer(value)
    ? { $bytes: value.toString("base64") }
    : value !== null && typeof value === "object"
      ? JSON.stringify(value)
      : value;
const decode = (value) =>
  value && typeof value === "object" && typeof value.$bytes === "string" ? Buffer.from(value.$bytes, "base64") : value;

async function tableColumns(connection) {
  const columns = await rows(connection, `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND IS_GENERATED = 'NEVER'
    ORDER BY TABLE_NAME, ORDINAL_POSITION`);
  const keys = await rows(connection, `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name
    FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'PRIMARY'
    ORDER BY TABLE_NAME, ORDINAL_POSITION`);
  const tables = new Map();
  for (const { tableName, name } of columns) {
    if (schemaTables.has(tableName)) continue;
    if (!tables.has(tableName)) tables.set(tableName, { columns: [], key: [] });
    tables.get(tableName).columns.push(name);
  }
  for (const { tableName, name } of keys) tables.get(tableName)?.key.push(name);
  return tables;
}

function uploadsIn(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).sort().map((name) => {
    const path = join(directory, name);
    const stat = lstatSync(path);
    if (!uploadKey.test(name) || !stat.isFile() || stat.isSymbolicLink())
      throw new Error("The uploads folder contains an unexpected entry; it was not backed up.");
    return { name, size: stat.size, sha256: fileDigest(path) };
  });
}

/**
 * Creates the backup folder for this second: rotapress-<stamp>, or the next free
 * rotapress-<stamp>-02 … -99 when backups start in the same second (an update,
 * Back up now and Terminal). Creating the folder claims its name, so two processes
 * never share one. The suffix keeps names in time order when sorted as text.
 */
export function reserveBackupFolder(backups, now = new Date()) {
  ensurePrivateDirectory(backups);
  const stamp = now.toISOString().replace(/[-:]/gu, "").replace(/\.\d+Z$/u, "Z");
  for (let attempt = 1; attempt < 100; attempt += 1) {
    const folder = join(backups, `rotapress-${stamp}${attempt === 1 ? "" : `-${String(attempt).padStart(2, "0")}`}`);
    try {
      mkdirSync(folder, { mode: 0o700 });
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
    ensurePrivateDirectory(folder);
    return folder;
  }
  throw new Error("Too many backups started in the same second; try again.");
}

/**
 * Writes a complete backup folder; the manifest is written last. `progress` hears
 * "database", "uploads" and "settings" as each part starts, with the folder. A
 * backup that stops removes its unfinished folder.
 */
export async function createBackup({ files, migratorUrl, release = {}, reason = "operator", progress = () => undefined }) {
  const folder = reserveBackupFolder(files.backups);
  try {
    return await writeBackup({ files, migratorUrl, release, reason, progress, folder });
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}

async function writeBackup({ files, migratorUrl, release, reason, progress, folder }) {
  progress("database", folder);
  const connection = await open(migratorUrl);
  const tables = {};
  let migrations;
  const output = createWriteStream(join(folder, "database.jsonl"), { mode: 0o600, flags: "wx" });
  try {
    await connection.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    migrations = await rows(connection,
      "SELECT tag, position, checksum, state FROM rotapress_migration ORDER BY position");
    if (!migrations.length || migrations.some((migration) => migration.state !== "applied"))
      throw new Error("Finish the database update before taking a backup.");
    for (const [table, { columns, key }] of await tableColumns(connection)) {
      const hash = digest();
      let count = 0;
      const list = columns.map((column) => mysql.escapeId(column)).join(", ");
      const order = (key.length ? key : columns).map((column) => mysql.escapeId(column)).join(", ");
      const stream = connection.connection
        .query({ sql: `SELECT ${list} FROM ${mysql.escapeId(table)} ORDER BY ${order}`, rowsAsArray: true })
        .stream();
      for await (const row of stream) {
        const line = `${JSON.stringify({ t: table, r: row.map(encode) })}\n`;
        hash.update(line);
        count += 1;
        if (!output.write(line)) await once(output, "drain");
      }
      tables[table] = { columns, rows: count, sha256: hash.digest("hex") };
    }
    await connection.query("COMMIT");
  } finally {
    output.end();
    await once(output, "close").catch(() => undefined);
    await connection.end();
  }
  progress("uploads", folder);
  const uploads = uploadsIn(files.uploads);
  ensurePrivateDirectory(join(folder, "uploads"));
  for (const upload of uploads) copyFileSync(join(files.uploads, upload.name), join(folder, "uploads", upload.name));
  progress("settings", folder);
  ensurePrivateDirectory(join(folder, "settings"));
  for (const name of settingsNames) {
    const source = join(files.directory, name);
    if (existsSync(source)) writePrivate(join(folder, "settings", name), readFileSync(source));
  }
  const manifest = {
    format,
    version: 1,
    createdAt: new Date().toISOString(),
    // "update" backups are pruned by later automatic updates and to make room for
    // backups requested in Settings ("owner"); others are kept.
    reason,
    release,
    migrations: migrations.map(({ tag, position, checksum }) => ({ tag, position, checksum })),
    database: { sha256: fileDigest(join(folder, "database.jsonl")), tables },
    uploads,
    settings: settingsNames.filter((name) => existsSync(join(folder, "settings", name))),
  };
  writePrivate(join(folder, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { folder, tables: Object.keys(tables).length, uploads: uploads.length };
}

function readManifest(folder) {
  const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
  if (manifest?.format !== format || manifest.version !== 1) throw new Error("This folder is not a RotaPress MariaDB backup.");
  if (fileDigest(join(folder, "database.jsonl")) !== manifest.database.sha256)
    throw new Error("The backup's database file does not match its manifest.");
  for (const upload of manifest.uploads)
    if (!uploadKey.test(upload.name) || fileDigest(join(folder, "uploads", upload.name)) !== upload.sha256)
      throw new Error("A backed-up upload does not match the manifest.");
  return manifest;
}

/** A backup this release cannot restore; `message` is a plain sentence. */
export class BackupIncompatible extends Error {}

/** Refuses a backup whose database history is not the start of this release's. */
export function assertCompatibleBackup(manifest) {
  const migrations = readMariaDbMigrations();
  if (!Array.isArray(manifest?.migrations) || !manifest.migrations.length)
    throw new BackupIncompatible("This backup's database history is missing.");
  manifest.migrations.forEach((entry, index) => {
    const migration = migrations[index];
    if (!migration || migration.tag !== entry?.tag || migration.checksum !== entry?.checksum)
      throw new BackupIncompatible("This backup comes from a newer or different release. Restore it with that release.");
  });
}

async function assertRestorable(connection, manifest) {
  assertCompatibleBackup(manifest);
  for (const { name } of await rows(connection,
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'")) {
    if (schemaTables.has(name)) continue;
    const [count] = await rows(connection, `SELECT COUNT(*) AS total FROM ${mysql.escapeId(name)}`);
    if (Number(count.total)) throw new Error("Restore needs an empty database. Nothing was changed.");
  }
}

async function loadRows(connection, folder, manifest) {
  const insert = async (table, batch) => {
    if (!batch.length) return;
    const columns = manifest.database.tables[table].columns.map((column) => mysql.escapeId(column)).join(", ");
    await connection.query(`INSERT INTO ${mysql.escapeId(table)} (${columns}) VALUES ?`, [batch]);
  };
  // The organization trigger creates each content generation; the backup's rows
  // replace those after every organization exists. Other tables stream in batches.
  const generations = [];
  let table = null;
  let batch = [];
  const lines = createInterface({ input: createReadStream(join(folder, "database.jsonl")), crlfDelay: Infinity });
  for await (const line of lines) {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error("The backup's database file is damaged."); // Never quotes the line.
    }
    const { t: name, r: row } = parsed;
    if (!Object.hasOwn(manifest.database.tables, name)) throw new Error("The backup contains an unexpected table.");
    if (name === "content_generation") {
      generations.push(row.map(decode));
      continue;
    }
    if (name !== table || batch.length >= 200) {
      await insert(table, batch);
      batch = [];
      table = name;
    }
    batch.push(row.map(decode));
  }
  if (table) await insert(table, batch);
  if (generations.length) {
    await connection.query("DELETE FROM `content_generation`");
    await insert("content_generation", generations);
  }
  for (const [name, { rows: expected }] of Object.entries(manifest.database.tables)) {
    const [count] = await rows(connection, `SELECT COUNT(*) AS total FROM ${mysql.escapeId(name)}`);
    if (Number(count.total) !== expected) throw new Error("A restored table does not match the backup.");
  }
}

/**
 * Restores into an empty database, an empty uploads folder and absent settings.
 * The new database accounts replace the backup's; its keys are kept. `step`
 * reports "load" (the database) and "files" (uploads and settings, written last).
 * `resume` (the installer's Try again) records that this backup's rows were
 * loaded into this database, so a restore that stopped afterwards continues
 * instead of refusing the database it filled itself; without it, as in Terminal,
 * every restore needs an empty database.
 * @param {{ files: ReturnType<typeof import("./settings.mjs").dataFiles>, folder: string, migratorUrl: string,
 *   runtimeUrl: string, appUrl?: string, step?: (id: string, work: () => Promise<any>) => Promise<any>,
 *   resume?: { loaded: (manifest: object) => boolean, save: (manifest: object) => void } }} options
 */
export async function restoreBackup({ files, folder, migratorUrl, runtimeUrl, appUrl, step = (_id, work) => work(), resume }) {
  const manifest = readManifest(folder);
  if (existsSync(files.runtime)) throw new Error("Move the existing settings away before restoring. Nothing was changed.");
  const resumed = Boolean(resume?.loaded(manifest));
  const listed = new Set(manifest.uploads.map((upload) => upload.name));
  // A continued restore may find the uploads it copied before it stopped.
  if (uploadsIn(files.uploads).some((upload) => !resumed || !listed.has(upload.name)))
    throw new Error("Restore needs an empty uploads folder. Nothing was changed.");
  await step("load", async () => {
    if (!resumed) {
      let connection = await open(migratorUrl);
      try {
        await assertRestorable(connection, manifest);
      } finally {
        await connection.end();
      }
      await applyMariaDbMigrations(migratorUrl, { through: manifest.migrations.at(-1).tag });
      connection = await open(migratorUrl);
      try {
        await connection.query("SET SESSION foreign_key_checks = 0");
        await connection.beginTransaction();
        try {
          await loadRows(connection, folder, manifest);
          await connection.commit();
        } catch (error) {
          await connection.rollback();
          throw error;
        }
      } finally {
        await connection.query("SET SESSION foreign_key_checks = 1").catch(() => undefined);
        await connection.end();
      }
      resume?.save(manifest);
    } else assertCompatibleBackup(manifest);
    await applyMariaDbMigrations(migratorUrl);
  });
  return step("files", async () => {
    ensurePrivateDirectory(files.uploads);
    for (const upload of manifest.uploads) copyFileSync(join(folder, "uploads", upload.name), join(files.uploads, upload.name));
    const saved = readSettings(join(folder, "settings", "rotapress.env"));
    const site = appUrl ?? saved.APP_URL;
    const cronKey = /Bearer ([A-Za-z0-9_-]{43})/u.exec(readFileSync(join(folder, "settings", "cron.curl"), "utf8"))?.[1];
    if (!cronKey) throw new Error("The backup's cron settings are incomplete.");
    writePrivate(files.migrator, envText({ MIGRATION_DATABASE_URL: migratorUrl }));
    writePrivate(files.cron, cronConfig(site, cronKey));
    // Written last: its presence switches server.js from the installer to the website.
    writePrivate(files.runtime, envText({ ...saved, DATABASE_URL: runtimeUrl, APP_URL: site, ROTAPRESS_DATA_DIR: settingsPath(files.directory) }));
    return { tables: Object.keys(manifest.database.tables).length, uploads: manifest.uploads.length };
  });
}
