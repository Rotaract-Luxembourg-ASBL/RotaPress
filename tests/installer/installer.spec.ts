import { randomUUID } from "node:crypto";
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { parseEnv } from "node:util";
import mysql from "mysql2/promise";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { createDatabaseByHand, existingCrontab, startInstaller, type Installer } from "./harness";

/*
 * B03: the shared-hosting installer in a real browser, on desktop and phone:
 * "Check your hosting", the install key, club details, the reviewed database
 * resources, installation progress and the finished status. Covers missing cPanel
 * tools, a refused cPanel step with retry, existing resources, an interrupted
 * installation and successful installations, with the scheduled tasks added to a
 * stand-in crontab after the owner's consent, or shown as Cron Jobs steps, and a
 * club restored from the backup file downloaded in Settings → Backups.
 */

const club = {
  "Website address": "https://club.rotapress-example.org",
  "Club name": "Installer Journey Club",
  "Owner email": "owner@rotapress-example.org",
  "Sender email": "club@rotapress-example.org",
  "SMTP server": "smtp.rotapress-example.org",
  "SMTP port": "587",
  "SMTP username": "journey",
  "SMTP password": "synthetic-smtp-password-1",
};

let installer: Installer | null = null;
const problems: string[] = [];

test.beforeEach(({ page }) => {
  problems.length = 0;
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
});
test.afterEach(async () => {
  await installer?.dispose();
  installer = null;
  // No Content-Security-Policy violation or script error on any installer page.
  expect(problems).toEqual([]);
});

const shot = (page: Page, info: TestInfo, name: string) =>
  page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
const row = (page: Page, id: string) => page.locator(`[data-check="${id}"]`);

async function checksDone(page: Page) {
  await expect(page.locator(".summary")).toBeVisible({ timeout: 30_000 });
}

async function enterKey(page: Page, current: Installer) {
  await page.goto(`${current.origin}/install`);
  await checksDone(page);
  // Before the key, nothing about the hosting account is shown.
  await expect(page.getByRole("heading", { name: "Your hosting account" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(current.prefix);
  await page.getByLabel("Install key", { exact: true }).fill(current.key());
  await page.getByRole("button", { name: "Continue" }).click();
  await checksDone(page);
  await expect(row(page, "conflicts")).toBeVisible();
}

async function enterDetails(page: Page, checkEmailForm = false) {
  await page.getByRole("link", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "How do you want to start?" })).toBeVisible();
  await page.getByRole("link", { name: "Start fresh" }).click();
  await expect(page.getByRole("heading", { name: "Tell RotaPress about your club" })).toBeVisible();
  if (checkEmailForm) {
    // Only the chosen email service's fields show; the test email reports in place.
    await expect(page.getByLabel("SMTP server", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Resend API key")).toBeHidden();
    await page.getByLabel("Email service").selectOption("resend");
    await expect(page.getByLabel("SMTP server", { exact: true })).toBeHidden();
    await page.getByLabel("Resend API key").fill("re_bad");
    await page.getByRole("button", { name: "Send test email" }).click();
    await expect(page.locator("#email-test-result")).toContainText("Enter a Resend API key.");
    await expect(page).toHaveURL(/\/install\/details$/u);
    await page.getByLabel("Email service").selectOption("smtp");
  }
  for (const [label, value] of Object.entries(club)) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Continue to review" }).click();
}

async function installed(page: Page, current: Installer, scheduled = false) {
  await expect(page.getByRole("heading", { name: "RotaPress is installed" })).toBeVisible({ timeout: 240_000 });
  const crontab = current.crontab.read()?.toString() ?? "";
  if (scheduled) {
    // Added with the owner's consent, after every line already there, once; not claimed as working.
    await expect(page.getByText("Added, not run yet")).toBeVisible();
    await expect(page.locator("#schedule-added")).toContainText("# BEGIN RotaPress scheduled tasks for ");
    await expect(page.locator("#schedule-added")).toContainText("cron.curl");
    // The source checkout is not the stable application folder: no update task, as in Settings.
    await expect(page.locator("#schedule-added")).not.toContainText("update --scheduled");
    await expect(page.locator("main")).toContainText("Check that it works: after five minutes, open");
    await expect(page.locator("#cron-command")).toHaveCount(0);
    expect(crontab.startsWith(existingCrontab)).toBe(true);
    expect(crontab.match(/cron\.curl/gu)).toHaveLength(1);
    expect(crontab).not.toContain("update --scheduled");
  } else {
    await expect(page.getByText("Not set up yet")).toBeVisible();
    await expect(page.locator("#cron-command")).toContainText("cron.curl");
    expect(crontab).toBe(existingCrontab);
  }
  await expect(page.locator("#setup-link")).toContainText("https://club.rotapress-example.org/setup#setup=");
  // An expired link is renewed from the status page, without Terminal.
  await expect(page.locator("main")).toContainText("Link expired? Open https://club.rotapress-example.org/install and choose Email a new setup link.");
  await expect(page.locator("main")).toContainText("The website account can only read and change club data");
  // The synthetic SMTP server does not exist: the link stays on the page and in the private file.
  await expect(page.locator("main")).toContainText("The setup email could not be sent.");
  await expect(page.locator("main")).toContainText("The SMTP server name could not be found.");
  // The installer hands over to the website once the result has been shown.
  expect(await current.exited()).toBe(0);
  // The email account went into the database: the website settings hold no email password.
  const settings = readFileSync(join(current.data, "rotapress.env"), "utf8");
  expect(settings).not.toContain(club["SMTP password"]);
  expect(settings).not.toMatch(/^(EMAIL_PROVIDER|SMTP_[A-Z]+)=/mu);
}

test("installs with a database created by hand when cPanel's tools are missing", async ({ page }, info) => {
  installer = await startInstaller({ ROTAPRESS_UAPI: join(tmpdir(), "rotapress-no-uapi") });
  // Nor may the application use crontab: no offer, the last page shows the Cron Jobs steps.
  installer.crontab.setMode("unavailable");
  await page.goto(`${installer.origin}/install`);
  await checksDone(page);
  await expect(row(page, "cpanel")).toHaveAttribute("data-status", "unavailable");
  await expect(row(page, "cpanel")).toContainText("cannot create the database for you");
  await expect(row(page, "node")).toHaveAttribute("data-status", "pass");
  await expect(row(page, "mariadb")).toContainText("MariaDB 11.4");
  await shot(page, info, "1-missing-tools-public");
  await enterKey(page, installer);
  await expect(row(page, "account")).toHaveAttribute("data-status", "unavailable");
  await expect(page.locator(".summary")).toContainText("cannot create the database for you");
  await shot(page, info, "2-missing-tools-account");
  await enterDetails(page);
  await expect(page.getByRole("heading", { name: "Connect your database" })).toBeVisible();
  await expect(page.locator("main")).toContainText("does not offer cPanel's database tools");
  await expect(page.getByLabel("Add these lines to Cron Jobs")).toHaveCount(0);
  await shot(page, info, "3-manual-database");
  const { migratorPassword, runtimePassword } = await createDatabaseByHand(installer);
  await page.getByLabel("Database server").fill("127.0.0.1");
  await page.getByLabel("Port").fill("53306");
  await page.getByLabel("Database name").fill(installer.names.database);
  await page.getByLabel("Installation account", { exact: true }).fill(installer.names.migrator);
  await page.getByLabel("Installation account password").fill(migratorPassword);
  await page.getByLabel("Website account", { exact: true }).fill(installer.names.runtime);
  await page.getByLabel("Website account password").fill(runtimePassword);
  await page.getByRole("button", { name: "Check and install" }).click();
  await installed(page, installer);
  await shot(page, info, "4-installed-manual");
  for (const secret of [migratorPassword, runtimePassword, club["SMTP password"]])
    await expect(page.locator("body")).not.toContainText(secret);
});

test("reports a refused cPanel step, then retries and installs", async ({ page }, info) => {
  installer = await startInstaller();
  await enterKey(page, installer);
  await expect(page.locator(".summary")).toContainText("Your hosting is ready");
  await expect(row(page, "account")).toContainText(`Your account prefix is ${installer.prefix}`);
  await expect(row(page, "account")).toContainText("Databases:");
  await expect(row(page, "conflicts")).toHaveAttribute("data-status", "pass");
  await shot(page, info, "1-checks-ready");
  await enterDetails(page, true);
  await expect(page.getByRole("heading", { name: "Review and install" })).toBeVisible();
  await expect(page.locator("main")).toContainText(installer.names.migrator);
  // The owner reads the exact lines before agreeing to add them to Cron Jobs.
  const offer = page.getByRole("group", { name: "Scheduled tasks" });
  await expect(offer.locator("#schedule-lines")).toContainText("cron.curl");
  await expect(offer.locator("#schedule-lines")).not.toContainText("update --scheduled");
  await expect(offer.getByLabel("Add these lines to Cron Jobs")).not.toBeChecked();
  await offer.getByLabel("Add these lines to Cron Jobs").check();
  await shot(page, info, "2-review");
  installer.deny("create_user");
  await page.getByRole("button", { name: "Create and install" }).click();
  await expect(page.getByRole("heading", { name: "Installation stopped" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-step="accounts"]')).toHaveAttribute("data-status", "failed");
  await expect(page.locator('[data-step="database"]')).toHaveAttribute("data-status", "done");
  await expect(page.getByRole("alert")).toContainText("cPanel refused Mysql::create_user");
  await expect(page.locator("main")).toContainText("Anything already created is kept");
  await shot(page, info, "3-refused");
  // Nothing was added to Cron Jobs while the installation stopped.
  expect(installer.crontab.read()?.toString()).toBe(existingCrontab);
  installer.deny("");
  // Try again keeps the owner's earlier consent.
  await page.getByRole("button", { name: "Try again" }).click();
  await installed(page, installer, true);
  await shot(page, info, "4-installed");
  const calls = installer.calls();
  expect(calls.filter((call) => call === "create_database")).toHaveLength(1);
  const [grants] = await installer.admin.query("SHOW GRANTS FOR ?@'%'", [installer.names.runtime]);
  const text = JSON.stringify(grants);
  expect(text).toContain("GRANT SELECT, INSERT, UPDATE, DELETE ON");
  expect(text).not.toContain("ALL PRIVILEGES");
});

test("keeps existing resources: refuses a foreign account and reuses an empty database only after confirmation", async ({ page }, info) => {
  installer = await startInstaller();
  const { admin, names } = installer;
  await admin.query("CREATE USER ?@'%' IDENTIFIED BY 'SomeoneElses-Password-1'", [names.runtime]);
  await enterKey(page, installer);
  await expect(row(page, "conflicts")).toHaveAttribute("data-status", "attention");
  await expect(row(page, "conflicts")).toContainText(`${names.runtime} already exists`);
  await expect(row(page, "conflicts")).toContainText("Needed for automatic database setup");
  await shot(page, info, "1-foreign-account");
  await enterDetails(page);
  await expect(page.getByRole("alert")).toContainText("already exists");
  await expect(page.getByRole("button", { name: "Create and install" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Enter database details myself" })).toBeVisible();
  await shot(page, info, "2-foreign-account-review");
  const other = await mysql.createConnection({ host: "127.0.0.1", port: 53306, user: names.runtime, password: "SomeoneElses-Password-1" });
  await other.end(); // Left unchanged.
  await admin.query("DROP USER ?@'%'", [names.runtime]);
  await admin.query(`CREATE DATABASE \`${names.database}\``);
  await page.goto(`${installer.origin}/install`);
  await checksDone(page);
  await page.getByRole("button", { name: "Check again" }).click();
  await checksDone(page);
  await expect(row(page, "conflicts")).toContainText(`The database ${names.database} already exists`);
  await expect(row(page, "conflicts")).toContainText("asked to confirm");
  await page.goto(`${installer.origin}/install/review`);
  const reuse = page.getByLabel(`Use the existing empty database ${names.database}`);
  await expect(reuse).toBeVisible();
  await shot(page, info, "3-reuse-confirmation");
  await reuse.check();
  await page.getByRole("button", { name: "Create and install" }).click();
  await installed(page, installer);
  expect(installer.calls()).not.toContain("create_database");
});

test("resumes safely after the installer is interrupted", async ({ page }, info) => {
  installer = await startInstaller({ FAKE_UAPI_SLOW: "set_privileges_on_database:8000" });
  await enterKey(page, installer);
  await enterDetails(page);
  await page.getByRole("button", { name: "Create and install" }).click();
  await expect(page.locator('[data-step="permissions"]')).toHaveAttribute("data-status", "running", { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Installing RotaPress" })).toBeVisible();
  await shot(page, info, "1-progress");
  // The application restarts mid-step, as Passenger or the owner might.
  await installer.restart({ FAKE_UAPI_SLOW: "" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Installation interrupted" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("interrupted during “Set permissions”");
  await expect(page.locator("main")).toContainText("Try again continues from there");
  await shot(page, info, "2-interrupted");
  await page.getByRole("button", { name: "Try again" }).click();
  await installed(page, installer);
  const calls = installer.calls();
  expect(calls.filter((call) => call === "create_database")).toHaveLength(1);
  expect(calls.filter((call) => call === "create_user")).toHaveLength(2);
});

test("explains cPanel tools that cannot run from the application, with technical details", async ({ page }, info) => {
  // As on Krystal: uapi exists inside CageFS but cannot reach the cPanel program.
  installer = await startInstaller({ FAKE_UAPI_CRASH: "get_restrictions" });
  await enterKey(page, installer);
  await expect(row(page, "cpanel")).toHaveAttribute("data-status", "attention");
  await expect(row(page, "cpanel")).toContainText("cannot run from Node.js applications here");
  await expect(row(page, "cpanel").getByText("Technical details")).toBeVisible();
  await expect(row(page, "cpanel").getByText("synthetic failure before answering")).toBeHidden();
  await shot(page, info, "1-cpanel-cannot-run");
  await enterDetails(page);
  await expect(page.getByRole("heading", { name: "Connect your database" })).toBeVisible();
  await expect(page.locator("main")).toContainText("cannot run from Node.js applications on this hosting");
  await page.getByText("Technical details").click();
  await expect(page.locator("main")).toContainText("synthetic failure before answering");
  await shot(page, info, "2-manual-with-details");
});

/** Row counts of every club table in one of the installer's databases. */
async function tableCounts(current: Installer) {
  const [tables] = await current.admin.query(
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
    [current.names.database]);
  const counts: Record<string, number> = {};
  for (const { name } of tables as { name: string }[]) {
    if (name === "rotapress_migration") continue;
    const [[row]] = await current.admin.query(`SELECT COUNT(*) AS total FROM \`${current.names.database}\`.\`${name}\``) as unknown as [[{ total: number }]];
    counts[name] = Number(row.total);
  }
  return counts;
}

test("restores a club from the backup file downloaded in Settings → Backups", async ({ page }, info) => {
  // The club to restore, installed here and backed up as the scheduled task does for Settings → Backups.
  installer = await startInstaller();
  await enterKey(page, installer);
  await enterDetails(page);
  await page.getByRole("button", { name: "Create and install" }).click();
  await expect(page.getByRole("heading", { name: "RotaPress is installed" })).toBeVisible({ timeout: 240_000 });
  // ES modules that read import.meta: loaded by Node itself, not compiled with this file.
  const { createBackup } = await import("../../scripts/release/backup.mjs");
  const { backupArchive, withheldTables } = await import("../../scripts/release/backup_archive.mjs");
  const { dataFiles, readSettings } = await import("../../scripts/release/settings.mjs");
  const source = dataFiles(installer.data);
  // The owner finished setup (synthetic: the club and its completed installation); a backup from before holds no club.
  const schema = `\`${installer.names.database}\``;
  await installer.admin.query(`INSERT INTO ${schema}.organization (id, name) VALUES (UUID(), 'Fictional Browser Club')`);
  await installer.admin.query(`UPDATE ${schema}.installation SET organization_id = (SELECT id FROM ${schema}.organization), ` +
    "completed_at = UTC_TIMESTAMP(3), claim_hash = NULL, claim_expires_at = NULL");
  mkdirSync(source.uploads, { recursive: true });
  writeFileSync(join(source.uploads, `${randomUUID()}.webp`), Buffer.alloc(60_000, 7));
  const made = await createBackup({ files: source, migratorUrl: readSettings(source.migrator).MIGRATION_DATABASE_URL,
    release: { version: "0.9.0" }, reason: "owner" });
  const download = await backupArchive(source.backups, made.folder.split(/[\\/]/u).at(-1)!);
  const archive = info.outputPath(download.filename);
  await pipeline(download.stream, createWriteStream(archive));
  const notes = info.outputPath("notes.tar.gz");
  writeFileSync(notes, "These are meeting notes, not a backup.");
  const original = await tableCounts(installer);
  const secret = parseEnv(readFileSync(source.runtime, "utf8")).BETTER_AUTH_SECRET!;
  await installer.dispose();

  // A new hosting account: the owner chooses to restore instead of starting fresh.
  installer = await startInstaller();
  await enterKey(page, installer);
  await page.getByRole("link", { name: "Continue", exact: true }).click();
  await page.getByRole("link", { name: "Restore a backup" }).click();
  await expect(page.getByRole("heading", { name: "Restore a backup" })).toBeVisible();
  await page.getByLabel("Backup file").setInputFiles(notes);
  await page.getByRole("button", { name: "Upload backup" }).click();
  await expect(page.getByRole("alert")).toContainText("This file is not a RotaPress backup.");
  await shot(page, info, "1-not-a-backup");
  await page.getByLabel("Backup file").setInputFiles(archive);
  await page.getByRole("button", { name: "Upload backup" }).click();
  await expect(page.getByText(download.filename)).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("main")).toContainText("RotaPress 0.9.0");
  await expect(page.locator("main")).toContainText("1 file");
  await shot(page, info, "2-backup-checked");
  await page.getByLabel("Website address").fill(club["Website address"]);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Review and restore" })).toBeVisible();
  await expect(page.locator("main")).toContainText(installer.names.database);
  await shot(page, info, "3-review");
  await page.getByRole("button", { name: "Create and restore" }).click();
  await expect(page.getByRole("heading", { name: "Your club is restored" })).toBeVisible({ timeout: 240_000 });
  await expect(page.locator("main")).toContainText("Everyone signs in again after a restore.");
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", `${club["Website address"]}/sign-in`);
  await expect(page.locator("#cron-command")).toContainText("cron.curl");
  await shot(page, info, "4-restored");
  await expect(page.locator("body")).not.toContainText(secret);
  expect(await installer.exited()).toBe(0);
  // Every club table as before, without sign-in sessions; the club's keys with the new database account.
  const restored = await tableCounts(installer);
  for (const [table, total] of Object.entries(original)) expect([table, restored[table]])
    // The audit log records the restore itself.
    .toEqual([table, withheldTables.has(table) ? 0 : table === "audit_entry" ? total + 1 : total]);
  const settings = parseEnv(readFileSync(join(installer.data, "rotapress.env"), "utf8"));
  expect(settings.BETTER_AUTH_SECRET).toBe(secret);
  expect(settings.DATABASE_URL).toContain(installer.names.runtime);
});
