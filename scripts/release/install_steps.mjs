import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import mysql from "mysql2/promise";
import {
  configureMariaDbSession,
  mariaDbAccountPrefix,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { probeDatabase } from "../hosting/probe_database.mjs";
import { applyMariaDbMigrations } from "../mariadb/migrations.mjs";
import { mariaDbAccess, saveInstallationSender, savedSenderMatches, senderProblems, singleLine, validSenderEmail } from "./email_accounts.mjs";
import {
  cronCommand,
  cronConfig,
  envText,
  secret,
  settingsPath,
  sha256,
  writePrivate,
} from "./settings.mjs";

/*
 * The installer's work after the install key: validate the entered settings, run
 * the host probe's database checks on both accounts, apply the reviewed migrations
 * with the installer account, nominate the owner through the normal setup claim,
 * save the email account in the database (encrypted, like accounts added in
 * Settings → Email) and save private settings. The website receives only the
 * restricted account and never an email password or key.
 */

/** Field names of the installer forms. Passwords and keys are never echoed back. */
export const secretFields = new Set(["migratorPassword", "runtimePassword", "smtpPassword", "resendKey"]);

/**
 * The website, club and email details of the installer's first form.
 * @param {Record<string, string>} input
 * @returns {{ errors: string[], site?: { appUrl: string, ownerEmail: string, sender: import("./email_accounts.mjs").Sender } }}
 */
/** The website's address as https://domain, or null. */
export function siteAddress(text) {
  try {
    const site = new URL(String(text ?? "").trim());
    if (site.protocol !== "https:" || site.username || site.password || site.search || site.hash ||
        site.pathname !== "/" || !site.hostname.includes(".") || /^(localhost|127\.|\[)/u.test(site.hostname))
      return null;
    return site.origin;
  } catch {
    return null;
  }
}
export const siteAddressError = "Enter the website address as https://your-domain, without a path.";

export function validateSite(input) {
  const errors = [];
  const value = (name) => String(input[name] ?? "").trim();
  const appUrl = siteAddress(value("siteUrl")) ?? "";
  if (!appUrl) errors.push(siteAddressError);
  const clubName = value("clubName");
  const provider = value("emailProvider");
  const ownerEmail = value("ownerEmail").toLowerCase();
  if (!singleLine(clubName, 100)) errors.push("Enter the club's name (up to 100 characters).");
  if (!validSenderEmail(ownerEmail) || ownerEmail.endsWith(".test"))
    errors.push("Enter the owner's email address.");
  const sender = {
    provider,
    senderName: singleLine(clubName, 100) ? clubName : "RotaPress",
    senderEmail: value("senderEmail").toLowerCase(),
    replyTo: "",
    smtp: provider === "smtp"
      ? { host: value("smtpHost").toLowerCase(), port: Number(value("smtpPort")), username: value("smtpUsername") }
      : null,
    secret: String((provider === "smtp" ? input.smtpPassword : input.resendKey) ?? ""),
  };
  errors.push(...senderProblems(sender));
  if (errors.length) return { errors: [...new Set(errors)] };
  return { errors, site: { appUrl, ownerEmail, sender } };
}

/**
 * The database and two accounts that the operator created themselves (the manual
 * path, for hosts without automatic setup).
 * @param {Record<string, string>} input
 * @returns {{ errors: string[], access?: { migratorUrl: string, runtimeUrl: string } }}
 */
export function validateDatabaseAccess(input) {
  const errors = [];
  const value = (name) => String(input[name] ?? "").trim();
  const host = value("databaseHost") || "localhost";
  const port = Number(value("databasePort") || 3306);
  if (!/^[A-Za-z0-9.-]{1,253}$/u.test(host) || !Number.isInteger(port) || port < 1 || port > 65535)
    errors.push("Enter the database server name and port from the hosting panel.");
  const database = value("databaseName");
  const migratorUser = value("migratorUser");
  const runtimeUser = value("runtimeUser");
  const migratorPrefix = mariaDbAccountPrefix(migratorUser, "migrator");
  const runtimePrefix = mariaDbAccountPrefix(runtimeUser, "app");
  if (migratorPrefix === null || runtimePrefix === null)
    errors.push("Name the installation account …rotapressmigrator (or …rotapress_migrator) and the website account …rotapressapp (or …rotapress_app).");
  else if (migratorPrefix !== runtimePrefix || database !== `${migratorPrefix}rotapress`)
    errors.push(`Use the same hosting prefix for both accounts and name the database ${migratorPrefix ?? ""}rotapress.`);
  for (const name of ["migratorPassword", "runtimePassword"])
    if (!singleLine(String(input[name] ?? ""), 200)) errors.push("Enter both database account passwords.");
  if (errors.length) return { errors: [...new Set(errors)] };
  const url = (user, password) =>
    `mariadb://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}`;
  return {
    errors,
    access: {
      migratorUrl: url(migratorUser, String(input.migratorPassword)),
      runtimeUrl: url(runtimeUser, String(input.runtimePassword)),
    },
  };
}

/**
 * Settings entered before the database step, bound to one installer session.
 * `schedule` is the owner's consent to add the scheduled tasks (task names and a
 * digest of their lines), kept for Try again. `mode` is "fresh", or "restore" when
 * the owner restores an uploaded backup (then `site` holds only the address).
 */
export function savePending(files, nonce, site, values, schedule = null, mode = "fresh") {
  writePrivate(files.pending, `${JSON.stringify({ nonce, mode, site, values, schedule, savedAt: new Date().toISOString() })}\n`);
}
export function readPending(files, nonce) {
  if (!existsSync(files.pending)) return null;
  const pending = JSON.parse(readFileSync(files.pending, "utf8"));
  return pending?.nonce === nonce ? pending : null;
}
export const clearPending = (files) => rmSync(files.pending, { force: true });

/** Database checks that failed before anything inside the database changed. */
export class ChecksFailed extends Error {
  /** @param {string[]} failures */
  constructor(failures) {
    super(failures.join(" "));
    this.failures = failures;
  }
}

/** Plain-language reasons for failed database checks, with the host panel's way forward. */
const probeReasons = {
  "mariadb:engine": "The database server does not use InnoDB as its default storage engine. Ask your host to make InnoDB the default.",
  "mariadb:binlog": "The database server writes statement-based binary logs, which protected records cannot use. Ask your host to switch to MIXED or ROW format.",
  "mariadb:named-lock": "The database server refused the named locks RotaPress uses to update safely. Ask your host to allow GET_LOCK.",
  "migrator:create-table": "The installation account could not create a table with a generated key. Check that it has all privileges on the database.",
  "migrator:create-trigger": "The installation account could not create triggers, which protect club history. Ask your host to allow TRIGGER for database accounts.",
  "mariadb:conditional-unique": "The database server did not enforce a unique key that RotaPress relies on.",
  "runtime:grants": "The website account must have only SELECT, INSERT, UPDATE and DELETE on this database.",
  "runtime:writes": "The website account could not save data.",
  "runtime:protected": "Protected history could be changed by the website account. Check that the installation and website accounts are different.",
  "runtime:schema": "The website account could change or remove tables. Remove its extra privileges in cPanel → MySQL Databases.",
  "runtime:read-committed": "The website account could not complete a transaction.",
  "mariadb:target": "Use two different accounts for the same database.",
};

/** Database checks the owner sees on the status page when they passed. */
const healthSummaries = {
  "mariadb:version": (detail) => `MariaDB ${String(detail).replace(/-.*$/u, "")}`,
  "mariadb:engine": () => "InnoDB storage engine",
  "runtime:grants": () => "The website account can only read and change club data",
  "runtime:protected": () => "Protected history cannot be changed by the website account",
  "runtime:schema": () => "The website account cannot change or remove tables",
};

/** Node and database checks; returns failed checks and passed health, never credentials. */
export async function installationChecks(settings, probe = probeDatabase) {
  const failures = [];
  const health = [];
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major !== 24 || minor < 21) failures.push(`Use Node.js 24.21 or a newer 24.x release (found ${process.versions.node}).`);
  await probe((id, status, detail) => {
    if (status === "fail") failures.push(probeReasons[id] ? `${probeReasons[id]} (${id})` : `${id}: ${detail}`);
    else if (status === "pass" && healthSummaries[id]) health.push(healthSummaries[id](detail));
  }, { migratorUrl: settings.migratorUrl, runtimeUrl: settings.runtimeUrl });
  return { failures, health };
}

async function migrator(settings, work) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(settings.migratorUrl));
  try {
    await configureMariaDbSession(connection);
    return await work(connection);
  } finally {
    await connection.end();
  }
}

/** Refuses a database that already holds a completed RotaPress installation. */
export async function assertFreshDatabase(settings) {
  await migrator(settings, async (connection) => {
    const [tables] = await connection.query(
      "SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'installation'",
    );
    if (!Number(tables[0].total)) return;
    const [rows] = await connection.query("SELECT completed_at AS completedAt FROM installation WHERE id = 1");
    if (rows[0]?.completedAt)
      throw new Error("This database already holds a RotaPress club. Restore it with its own settings instead.");
  });
}

/**
 * Applies migrations, nominates the owner with a one-hour setup claim, exactly as
 * Docker hosting does, and saves the email account in use, sealed with this
 * installation's new encryption key and read back before the key is kept. The
 * owner still verifies their email before setup. A retry replaces the account
 * an earlier attempt saved with an older key.
 */
export async function prepareDatabase(settings, migrate = applyMariaDbMigrations) {
  await migrate(settings.migratorUrl);
  const claim = secret();
  await migrator(settings, async (connection) => {
    await connection.query(
      `INSERT INTO installation (id, claim_hash, nominated_email, claim_expires_at)
       VALUES (1, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))
       ON DUPLICATE KEY UPDATE claim_hash = IF(completed_at IS NULL, VALUES(claim_hash), claim_hash),
         nominated_email = IF(completed_at IS NULL, VALUES(nominated_email), nominated_email),
         claim_expires_at = IF(completed_at IS NULL, VALUES(claim_expires_at), claim_expires_at)`,
      [sha256(claim), settings.ownerEmail],
    );
    const [rows] = await connection.query("SELECT claim_hash AS claimHash FROM installation WHERE id = 1");
    if (rows[0]?.claimHash !== sha256(claim))
      throw new Error("This database already holds a RotaPress club.");
    const db = mariaDbAccess(connection);
    const saved = await saveInstallationSender(db, settings.encryptionKey, settings.sender, { replacePending: true });
    if (!(await savedSenderMatches(db, settings.encryptionKey, saved.id, settings.sender)))
      throw new Error("The email account could not be saved in the database.");
  });
  return claim;
}

/** Writes the website, migrator and cron settings; returns what the operator sees once. */
export function saveSettings(files, settings, claim) {
  const cronKey = secret();
  writePrivate(files.migrator, envText({ MIGRATION_DATABASE_URL: settings.migratorUrl }));
  writePrivate(files.cron, cronConfig(settings.appUrl, cronKey));
  const setupLink = `${settings.appUrl}/setup#setup=${claim}`;
  writePrivate(files.setupLink, `${setupLink}\n`);
  // Kept for the owner to copy again from File Manager; it holds no key.
  writePrivate(files.cronCommand, `${cronCommand(files)}\n`);
  // Written last: its presence switches server.js from the installer to the website.
  writePrivate(files.runtime, envText({
    ROTAPRESS_DEPLOYMENT: "hosted",
    ROTAPRESS_ENVIRONMENT: "production",
    ROTAPRESS_PROXY: "none",
    DATABASE_ENGINE: "mariadb",
    DATABASE_URL: settings.runtimeUrl,
    APP_URL: settings.appUrl,
    BETTER_AUTH_SECRET: secret(48),
    INTEGRATION_ENCRYPTION_KEY: settings.encryptionKey,
    ROTAPRESS_DATA_DIR: settingsPath(files.directory),
    ROTAPRESS_CRON_KEY_SHA256: sha256(cronKey),
    // The email account itself is in the database (prepareDatabase), never in a file.
    EMAIL_REMOTE_DELIVERY_ENABLED: "true",
  }));
  return { setupLink, cron: cronCommand(files) };
}

/**
 * The installation after the database accounts exist (created by the installer or
 * entered by the operator): host checks, a fresh database, migrations, the owner
 * claim and private settings. Returns failed checks instead of continuing.
 * `step` reports progress: "check", "migrate", then "save".
 */
export async function completeInstallation(files, site, access, step = (_id, work) => work()) {
  // The key that seals the email account; saved with the website settings last.
  const settings = { ...site, ...access, encryptionKey: randomBytes(32).toString("hex") };
  let health;
  try {
    health = await step("check", async () => {
      const checks = await installationChecks(settings);
      // Thrown inside the step, so progress shows where the installation stopped.
      if (checks.failures.length) throw new ChecksFailed(checks.failures);
      await assertFreshDatabase(settings);
      return checks.health;
    });
  } catch (error) {
    if (error instanceof ChecksFailed) return { failed: error.failures };
    throw error;
  }
  const claim = await step("migrate", () => prepareDatabase(settings));
  const result = await step("save", async () => saveSettings(files, settings, claim));
  return { failed: [], result: { ...result, health: [...health, "Tables match this release"] } };
}
