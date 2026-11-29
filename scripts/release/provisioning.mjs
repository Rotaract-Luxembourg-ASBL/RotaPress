import { randomInt } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import {
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { writePrivate } from "./settings.mjs";

/*
 * Creates the club's database and its two accounts through cPanel: one for
 * installation and updates (all privileges on this database only) and one for the
 * website (SELECT, INSERT, UPDATE, DELETE). Every step is recorded in a protected
 * file before and after it runs, so a retry resumes without duplicate accounts or
 * changed passwords, and never touches a resource RotaPress did not create unless
 * the owner explicitly approved reusing an empty database.
 */

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
/** 40 letters and digits (about 230 bits): strong for cPanel and safe in URLs. */
export const generatedPassword = () =>
  Array.from({ length: 40 }, () => alphabet[randomInt(alphabet.length)]).join("");

export const websitePrivileges = "SELECT,INSERT,UPDATE,DELETE";
const roles = ["migrator", "runtime"];

/** The names RotaPress uses with a cPanel database prefix such as `cpuser_`. */
export function resourceNames(prefix) {
  return {
    database: `${prefix}rotapress`,
    migrator: `${prefix}rotapressmigrator`,
    runtime: `${prefix}rotapressapp`,
  };
}

function readRecord(files, names) {
  if (!existsSync(files.provisioning)) return null;
  const record = JSON.parse(readFileSync(files.provisioning, "utf8"));
  return record?.names?.database === names.database ? record : null;
}
const saveRecord = (files, record) =>
  writePrivate(files.provisioning, `${JSON.stringify(record, null, 2)}\n`);

/**
 * Inspects the account without changing it: the prefix and name limits, and
 * whether each resource is new, created earlier by this installer, or someone
 * else's. Returns what the installer would do and any reason it cannot.
 */
export async function planProvisioning(cpanel, files) {
  const { prefix, maxDatabaseName, maxUsername } = await cpanel.restrictions();
  const names = resourceNames(prefix);
  const limitProblems = [];
  const conflictProblems = [];
  if (prefix && !/^[a-z0-9]{1,16}_$/u.test(prefix))
    limitProblems.push(`This account's database prefix (${prefix}) is not supported for automatic setup.`);
  if (names.database.length > maxDatabaseName || names.migrator.length > maxUsername)
    limitProblems.push(`cPanel limits database account names to ${maxUsername} characters, shorter than ${names.migrator}.`);
  const record = readRecord(files, names);
  const [databases, users] = await Promise.all([cpanel.databases(), cpanel.users()]);
  const existingUsers = new Set(users.map((user) => user.name));
  const account = (/** @type {"migrator" | "runtime"} */ role) => ({
    name: names[role],
    exists: existingUsers.has(names[role]),
    ours: Boolean(record?.accounts?.[role]?.password),
  });
  const accounts = { migrator: account("migrator"), runtime: account("runtime") };
  for (const { name, exists, ours } of Object.values(accounts)) {
    if (exists && !ours)
      conflictProblems.push(
        `A database account named ${name} already exists, and RotaPress does not know its password. ` +
          "If you created it for RotaPress and nothing else uses it, delete it in cPanel → MySQL Databases, " +
          "then check again. Otherwise enter its details yourself.",
      );
  }
  const found = databases.find((item) => item.name === names.database);
  let database;
  if (!found) database = { action: "create" };
  else if (record?.database?.creating || record?.database?.reuseApproved) database = { action: "resume" };
  else {
    // Inspected before reuse is offered; applyProvisioning checks again with access.
    const objects = await cpanel.objectsIn(names.database);
    database = { action: "reuse", inspected: objects !== null };
    const others = found.users.filter((user) => user !== names.migrator && user !== names.runtime);
    if (others.length)
      conflictProblems.push(
        `The database ${names.database} already gives access to ${others.join(", ")}. ` +
          "RotaPress will not use a database that another account can open.",
      );
    if (objects)
      conflictProblems.push(
        `The database ${names.database} already holds ${objects} tables or other objects. ` +
          "RotaPress only uses an empty database and has not changed it.",
      );
  }
  const problems = [...limitProblems, ...conflictProblems];
  return {
    prefix, names, database, accounts, problems, limitProblems, conflictProblems,
    limits: { maxDatabaseName, maxUsername },
  };
}

async function databaseObjects(url) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(url));
  try {
    await configureMariaDbSession(connection);
    const [[row]] = await connection.query(`SELECT
      (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()) +
      (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()) +
      (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()) +
      (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE()) AS total`);
    return Number(row.total);
  } finally {
    await connection.end();
  }
}

/**
 * Creates (or resumes) the resources of a plan without problems and returns the
 * two database URLs. `address` is the database server as cPanel accounts reach it.
 * `step` reports progress: "database", "accounts", then "permissions".
 */
export async function applyProvisioning(cpanel, files, plan, {
  reuseApproved = false, address = "localhost:3306", step = (_id, work) => work(),
} = {}) {
  if (plan.problems.length) throw new Error(plan.problems[0]);
  const { names } = plan;
  if (plan.database.action === "reuse" && !reuseApproved)
    throw new Error(`Confirm that RotaPress may use the existing database ${names.database}.`);
  const record = readRecord(files, names) ?? { version: 1, names, database: {}, accounts: {} };
  const save = () => saveRecord(files, record);
  await step("database", async () => {
    if (plan.database.action === "create") {
      record.database.creating = true; // Recorded first: a retry knows the database is ours.
      save();
      await cpanel.createDatabase(names.database);
      record.database.created = true;
      save();
    } else if (plan.database.action === "reuse") {
      record.database.reuseApproved = true;
      save();
    }
  });
  await step("accounts", async () => {
    for (const role of roles) {
      const account = (record.accounts[role] ??= {});
      if (!account.password) {
        account.password = generatedPassword(); // Saved before creation, never changed later.
        save();
      }
      if (!plan.accounts[role].exists) await cpanel.createUser(names[role], account.password);
      account.created = true;
      save();
    }
  });
  const url = (role) =>
    `mariadb://${encodeURIComponent(names[role])}:${encodeURIComponent(record.accounts[role].password)}@${address}/${names.database}`;
  const urls = { migratorUrl: url("migrator"), runtimeUrl: url("runtime") };
  await step("permissions", async () => {
    await cpanel.grant(names.migrator, names.database, "ALL PRIVILEGES");
    await cpanel.grant(names.runtime, names.database, websitePrivileges);
    if (record.database.reuseApproved && !record.database.verifiedEmpty) {
      const objects = await databaseObjects(urls.migratorUrl);
      if (objects) {
        for (const role of roles) await cpanel.revoke(names[role], names.database).catch(() => undefined);
        delete record.database.reuseApproved;
        save();
        throw new Error(`The database ${names.database} is not empty (${objects} objects). RotaPress did not change it.`);
      }
      record.database.verifiedEmpty = true;
      save();
    }
  });
  return urls;
}

/**
 * After any completed installation, automatic or manual, the record keeps names but
 * no passwords: the settings hold the accounts in use.
 */
export function finishProvisioning(files) {
  if (!existsSync(files.provisioning)) return;
  const record = JSON.parse(readFileSync(files.provisioning, "utf8"));
  for (const role of roles) if (record.accounts?.[role]) delete record.accounts[role].password;
  record.completedAt = new Date().toISOString();
  saveRecord(files, record);
}
