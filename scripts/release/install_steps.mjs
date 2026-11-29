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
 * with the installer account, nominate the owner through the normal setup claim
 * and save private settings. The website receives only the restricted account.
 */

const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const singleLine = (value, max) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max &&
  [...value].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127);
const publicHost = (host) =>
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u.test(host) && host.includes(".") &&
  !/^\d+(\.\d+){3}$/u.test(host) &&
  !/(^|\.)(local|localhost|internal|test|invalid|example)$/u.test(host);

/** Field names of the installer forms. Passwords and keys are never echoed back. */
export const secretFields = new Set(["migratorPassword", "runtimePassword", "smtpPassword", "resendKey"]);

/**
 * The website, club and email details of the installer's first form.
 * @param {Record<string, string>} input
 * @returns {{ errors: string[], site?: { appUrl: string, ownerEmail: string, emailSettings: object } }}
 */
export function validateSite(input) {
  const errors = [];
  const value = (name) => String(input[name] ?? "").trim();
  let appUrl = "";
  try {
    const site = new URL(value("siteUrl"));
    if (site.protocol !== "https:" || site.username || site.password || site.search || site.hash ||
        site.pathname !== "/" || !site.hostname.includes(".") || /^(localhost|127\.|\[)/u.test(site.hostname))
      throw new Error();
    appUrl = site.origin;
  } catch {
    errors.push("Enter the website address as https://your-domain, without a path.");
  }
  const clubName = value("clubName");
  const provider = value("emailProvider");
  const senderEmail = value("senderEmail").toLowerCase();
  const ownerEmail = value("ownerEmail").toLowerCase();
  if (!singleLine(clubName, 100)) errors.push("Enter the club's name (up to 100 characters).");
  if (!email.test(ownerEmail) || ownerEmail.length > 254 || ownerEmail.endsWith(".test"))
    errors.push("Enter the owner's email address.");
  if (!email.test(senderEmail) || senderEmail.length > 254)
    errors.push("Enter the verified sender email address of your email service.");
  const emailSettings = { EMAIL_PROVIDER: provider, EMAIL_FROM_NAME: clubName, EMAIL_FROM_ADDRESS: senderEmail };
  if (provider === "smtp") {
    const smtpHost = value("smtpHost").toLowerCase();
    const smtpPort = Number(value("smtpPort"));
    if (!publicHost(smtpHost) || ![465, 587].includes(smtpPort) || !singleLine(value("smtpUsername"), 200) ||
        !singleLine(String(input.smtpPassword ?? ""), 200))
      errors.push("Enter your SMTP provider's public host name, port 465 or 587, username and password.");
    Object.assign(emailSettings, {
      SMTP_HOST: smtpHost,
      SMTP_PORT: String(smtpPort),
      SMTP_USERNAME: value("smtpUsername"),
      SMTP_PASSWORD: String(input.smtpPassword ?? ""),
    });
  } else if (provider === "resend") {
    if (!/^re_[a-zA-Z0-9_-]{12,197}$/u.test(String(input.resendKey ?? "")))
      errors.push("Enter a Resend API key.");
    emailSettings.RESEND_API_KEY = String(input.resendKey ?? "");
  } else errors.push("Choose SMTP or Resend for email.");
  if (errors.length) return { errors: [...new Set(errors)] };
  return { errors, site: { appUrl, ownerEmail, emailSettings } };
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

/** Settings entered before the database step, bound to one installer session. */
export function savePending(files, nonce, site, values) {
  writePrivate(files.pending, `${JSON.stringify({ nonce, site, values, savedAt: new Date().toISOString() })}\n`);
}
export function readPending(files, nonce) {
  if (!existsSync(files.pending)) return null;
  const pending = JSON.parse(readFileSync(files.pending, "utf8"));
  return pending?.nonce === nonce ? pending : null;
}
export const clearPending = (files) => rmSync(files.pending, { force: true });

/** Node and database checks; returns failed check details, never credentials. */
export async function installationChecks(settings, probe = probeDatabase) {
  const failures = [];
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major !== 24 || minor < 21) failures.push(`Use Node.js 24.21 or a newer 24.x release (found ${process.versions.node}).`);
  await probe((id, status, detail) => {
    if (status === "fail") failures.push(`${id}: ${detail}`);
  }, { migratorUrl: settings.migratorUrl, runtimeUrl: settings.runtimeUrl });
  return failures;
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
 * Applies migrations and nominates the owner with a one-hour setup claim, exactly
 * as Docker hosting does. The owner still verifies their email before setup.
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
  // Written last: its presence switches server.js from the installer to the website.
  writePrivate(files.runtime, envText({
    ROTAPRESS_DEPLOYMENT: "hosted",
    ROTAPRESS_ENVIRONMENT: "production",
    ROTAPRESS_PROXY: "none",
    DATABASE_ENGINE: "mariadb",
    DATABASE_URL: settings.runtimeUrl,
    APP_URL: settings.appUrl,
    BETTER_AUTH_SECRET: secret(48),
    INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    ROTAPRESS_DATA_DIR: settingsPath(files.directory),
    ROTAPRESS_CRON_KEY_SHA256: sha256(cronKey),
    EMAIL_REMOTE_DELIVERY_ENABLED: "true",
    ...settings.emailSettings,
  }));
  return { setupLink, cron: cronCommand(files) };
}

/**
 * The installation after the database accounts exist (created by the installer or
 * entered by the operator): host checks, a fresh database, migrations, the owner
 * claim and private settings. Returns failed checks instead of continuing.
 */
export async function completeInstallation(files, site, access) {
  const settings = { ...site, ...access };
  const failed = await installationChecks(settings);
  if (failed.length) return { failed };
  await assertFreshDatabase(settings);
  const claim = await prepareDatabase(settings);
  return { failed, result: saveSettings(files, settings, claim) };
}
