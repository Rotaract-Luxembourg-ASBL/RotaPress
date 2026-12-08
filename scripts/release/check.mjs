import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import mysql from "mysql2/promise";
import { crontabStandIn } from "../../tests/release/crontab-stand-in.mjs";
import { backupArchive, listBackups, withheldTables } from "./backup_archive.mjs";
import { rehearseInstallerRestore } from "./check_restore.mjs";
import { rehearseUpdates } from "./check_updates.mjs";

/*
 * Rehearses a shared-hosting installation of a built release on the local MariaDB
 * container (node scripts/pnpm.mjs mariadb:prepare), with cPanel-shaped database
 * accounts: installer (adding the scheduled tasks to a stand-in crontab after the
 * owner's consent), website start, health, cron, status, backup, a backup
 * requested in Settings and made by the scheduled task, a fresh restore of its
 * download in Terminal and from the browser through the installer
 * (check_restore.mjs), refusals and automatic updates (check_updates.mjs). The site is the
 * release archive extracted as the stable application folder. Synthetic data only;
 * servers bind to loopback; generated credentials are never printed.
 * Usage: node scripts/pnpm.mjs release:check [--keep]
 */

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { values } = parseArgs({ options: { keep: { type: "boolean", default: false } } });
// The most recently built release (names carry a commit hash, which does not sort by time).
const builtAt = (folder) => {
  try {
    return Date.parse(JSON.parse(readFileSync(join(folder, "RELEASE.json"), "utf8")).builtAt) || 0;
  } catch {
    return 0;
  }
};
const release = readdirSync(join(root, ".local", "release"))
  .filter((name) => /^rotapress-.+-mariadb$/u.test(name))
  .map((name) => join(root, ".local", "release", name))
  .sort((a, b) => builtAt(a) - builtAt(b))
  .at(-1);
if (!release) throw new Error("Build a release first: node scripts/release/build.mjs");
const work = join(root, ".local", "release-check", randomBytes(4).toString("hex"));
const name = release.split(/[\\/]/u).at(-1);
// The archive extracts to rotapress/: bootstrap, current.json and releases/<name>/.
const site = join(work, "rotapress");
const siteUrl = "https://release-check.rotapress-example.org";
const port = 56173;
const origin = `http://127.0.0.1:${port}`;
const steps = [];
const pass = (name, detail = "") => steps.push({ name, status: "pass", detail });
const check = (condition, name, detail = "") => {
  if (!condition) throw new Error(`${name} failed${detail ? `: ${detail}` : ""}`);
  pass(name, detail);
};

const secrets = parseEnv(readFileSync(join(root, ".local", "mariadb.env"), "utf8"));
const admin = await mysql.createConnection({
  host: "127.0.0.1", port: 53306, user: "root", password: secrets.MARIADB_ROOT_PASSWORD, multipleStatements: false,
});
const accounts = {};
async function provision(prefix) {
  const password = () => randomBytes(24).toString("hex");
  const database = `${prefix}rotapress`;
  const migrator = { user: `${prefix}rotapressmigrator`, password: password() };
  const app = { user: `${prefix}rotapressapp`, password: password() };
  await drop(prefix);
  await admin.query(`CREATE DATABASE \`${database}\``);
  for (const account of [migrator, app]) await admin.query("CREATE USER ?@'%' IDENTIFIED BY ?", [account.user, account.password]);
  await admin.query(`GRANT ALL PRIVILEGES ON \`${database}\`.* TO ?@'%'`, [migrator.user]);
  await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${database}\`.* TO ?@'%'`, [app.user]);
  const url = (account) => `mariadb://${account.user}:${account.password}@127.0.0.1:53306/${database}`;
  accounts[prefix] = { database, migrator, app, migratorUrl: url(migrator), runtimeUrl: url(app) };
  return accounts[prefix];
}
async function drop(prefix) {
  await admin.query(`DROP DATABASE IF EXISTS \`${prefix}rotapress\``);
  for (const user of [`${prefix}rotapressmigrator`, `${prefix}rotapressapp`]) await admin.query("DROP USER IF EXISTS ?@'%'", [user]);
}

// The installer adds the scheduled tasks to this stand-in crontab, never a real one.
const existingCrontab = 'MAILTO="club@rotapress-example.org"\n15 3 * * * /usr/local/bin/other-task\n';
const crontab = crontabStandIn(join(work, "crontab"), { content: existingCrontab });
const environment = (dataDir, extra = {}) => ({
  ROTAPRESS_CRONTAB: crontab.command,
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: work,
  USERPROFILE: work,
  ROTAPRESS_DATA_DIR: dataDir,
  PORT: String(port),
  HOSTNAME: "127.0.0.1",
  ...extra,
});
const servers = new Set();
function start(dataDir, extra = {}) {
  const child = spawn(process.execPath, ["server.js"], { cwd: site, env: environment(dataDir, extra), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const output = [];
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
  const exited = new Promise((done) => child.once("exit", (code) => { servers.delete(child); done(code); }));
  servers.add(child);
  return { child, exited, output };
}
async function waitFor(path, accept, attempts = 120) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(`${origin}${path}`, { redirect: "manual" });
      if (accept(response)) return response;
    } catch { /* not listening yet */ }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`${path} did not become ready`);
}
/** A page once `ready` accepts it (pages that show progress refresh until then). */
async function waitForPage(path, headers, ready, attempts = 120) {
  let html = "";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    html = await (await fetch(`${origin}${path}`, { headers })).text();
    if (ready(html)) return html;
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`${path} did not finish: ${html.slice(0, 200)}`);
}
const cli = (dataDir, args, extra = {}) =>
  execFileSync(process.execPath, ["rotapress.mjs", ...args], { cwd: site, env: environment(dataDir, extra), encoding: "utf8", windowsHide: true });
const form = (fields) => ({ "content-type": "application/x-www-form-urlencoded", origin, body: new URLSearchParams(fields).toString() });

async function counts(database) {
  const [tables] = await admin.query(
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME", [database]);
  const result = {};
  for (const { name } of tables) {
    if (name === "rotapress_migration") continue;
    const [[row]] = await admin.query(`SELECT COUNT(*) AS total FROM \`${database}\`.\`${name}\``);
    result[name] = Number(row.total);
  }
  return result;
}

try {
  mkdirSync(work, { recursive: true });
  // Relative names: GNU tar reads a drive letter (c:) as a remote host.
  execFileSync("tar", ["-xzf", `../../release/${name}.tar.gz`], { cwd: work, windowsHide: true });
  check(!existsSync(join(site, "node_modules")) && existsSync(join(site, "server.js")) &&
    existsSync(join(site, "releases", name, "app", "next-server.js")) &&
    JSON.parse(readFileSync(join(site, "current.json"), "utf8")).release === name,
  "archive extracts to the application folder", "bootstrap, current.json and releases/<name>, no root node_modules");
  // The first installation creates its database through a local stand-in for
  // cPanel's uapi (tests/release/fake-uapi.mjs), with the account prefix rpcheck1_.
  await drop("rpcheck1_");
  accounts.rpcheck1_ = { database: "rpcheck1_rotapress" };
  const standIn = {
    ROTAPRESS_UAPI: join(root, "tests", "release", "fake-uapi.mjs"),
    ROTAPRESS_DATABASE_ADDRESS: "127.0.0.1:53306",
    FAKE_UAPI_ROOT_URL: `mysql://root:${encodeURIComponent(secrets.MARIADB_ROOT_PASSWORD)}@127.0.0.1:53306`,
    FAKE_UAPI_PREFIX: "rpcheck1_",
    FAKE_UAPI_DENY_FILE: join(work, "uapi-deny.txt"),
    FAKE_UAPI_LOG: join(work, "uapi.log"),
  };
  const data = join(work, "data");

  let server = start(data, standIn);
  await waitFor("/install", (response) => response.status === 200);
  const publicChecks = await waitForPage("/install", {}, (html) => html.includes('class="summary'));
  check(publicChecks.includes("Check your hosting") && publicChecks.includes('data-check="mariadb" data-status="pass"') &&
    !publicChecks.includes("rpcheck1_"), "installer checks the server before the key without account details");
  const key = readFileSync(join(data, "install-key.txt"), "utf8").split(/\r?\n/u)[0];
  const wrong = await fetch(`${origin}/install/key`, { method: "POST", headers: form({}), body: form({ key: randomBytes(32).toString("base64url") }).body });
  check(wrong.status === 401, "installer refuses a wrong key");
  const accepted = await fetch(`${origin}/install/key`, { method: "POST", headers: form({}), body: form({ key }).body, redirect: "manual" });
  const cookie = accepted.headers.get("set-cookie")?.split(";")[0];
  check(accepted.status === 303 && Boolean(cookie), "installer accepts the one-time key");
  check(!existsSync(join(data, "install-key.txt")), "install key is removed after use");
  const accountChecks = await waitForPage("/install", { cookie }, (html) => html.includes('class="summary'));
  check(accountChecks.includes('data-check="account" data-status="pass"') && accountChecks.includes("Your account prefix is rpcheck1_") &&
    accountChecks.includes("Your hosting is ready"), "installer checks the cPanel account after the key");
  const formPage = await (await fetch(`${origin}/install/details`, { headers: { cookie } })).text();
  const csrf = /name="csrf" value="([^"]+)"/u.exec(formPage)?.[1];
  check(Boolean(csrf), "installer shows the club details form");
  const fields = {
    csrf, siteUrl, clubName: "Release Check Club", ownerEmail: "owner@rotapress-example.org", emailProvider: "smtp",
    senderEmail: "club@rotapress-example.org", smtpHost: "smtp.rotapress-example.org", smtpPort: "587",
    smtpUsername: "release-check", smtpPassword: randomBytes(12).toString("hex"),
  };
  const firstError = (html) => (/<li>([^<]+)<\/li>/u.exec(html) ?? [])[1] ?? "";
  const kept = await fetch(`${origin}/install/settings`, { method: "POST", headers: { ...form({}), cookie }, body: form(fields).body, redirect: "manual" });
  check(kept.status === 303 && kept.headers.get("location") === "/install/review", "installer keeps the details and opens the review",
    kept.status === 303 ? "" : firstError(await kept.text()));
  const reviewed = await fetch(`${origin}/install/review`, { headers: { cookie } });
  const review = await reviewed.text();
  check(reviewed.status === 200 && review.includes("Review and install") && review.includes("rpcheck1_rotapressapp") &&
    !existsSync(join(data, "provisioning.json")), "installer shows the database and accounts before creating anything",
  reviewed.status === 200 ? firstError(review) : `status ${reviewed.status}`);
  const manualView = await (await fetch(`${origin}/install/manual`, { headers: { cookie } })).text();
  check(manualView.includes("Connect your database"), "installer keeps the manual database option");
  // The owner agrees to the exact Cron Jobs lines the review shows.
  const scheduleTasks = /name="scheduleTasks" value="([a-z,]+)"/u.exec(review)?.[1];
  const scheduleFingerprint = /name="scheduleFingerprint" value="([a-f0-9]{64})"/u.exec(review)?.[1];
  check(review.includes("Add these lines to Cron Jobs") && review.includes(`${join(site, "rotapress.mjs")}&#34; update --scheduled`) &&
    scheduleTasks === "jobs,update" && Boolean(scheduleFingerprint), "installer shows the exact Cron Jobs lines before offering to add them");
  const consent = { scheduleOffered: "1", schedule: "yes", scheduleTasks, scheduleFingerprint };
  // Try again sends no consent field: the first attempt's consent applies.
  const submitSetup = (extra = {}) => fetch(`${origin}/install/provision`, { method: "POST", headers: { ...form({}), cookie }, body: form({ csrf, ...extra }).body, redirect: "manual" });
  const progress = () => waitForPage("/install/progress", { cookie }, (html) => !/ data-poll>/u.test(html), 480);
  // cPanel refuses to create accounts (as without the feature); the retry continues.
  writeFileSync(standIn.FAKE_UAPI_DENY_FILE, "create_user");
  const denied = await submitSetup(consent);
  const deniedPage = await progress();
  const saved = JSON.parse(readFileSync(join(data, "provisioning.json"), "utf8"));
  check(denied.status === 303 && deniedPage.includes("Installation stopped") && deniedPage.includes("cPanel refused Mysql::create_user") &&
    deniedPage.includes("Anything already created is kept") && !deniedPage.includes(saved.accounts.migrator.password) &&
    !readFileSync(join(data, "install-progress.json"), "utf8").includes(saved.accounts.migrator.password),
  "installer reports a refused cPanel step without secrets", `status ${denied.status}: ${firstError(deniedPage)}`);
  check(crontab.read()?.toString() === existingCrontab, "a stopped installation adds nothing to Cron Jobs");
  writeFileSync(standIn.FAKE_UAPI_DENY_FILE, "");
  const installed = await submitSetup();
  const done = await progress();
  check(installed.status === 303 && done.includes("RotaPress is installed") && done.includes("Added, not run yet"),
    "installer creates the database and accounts, migrates and saves settings", firstError(done));
  const crontabAfter = crontab.read()?.toString() ?? "";
  check(crontabAfter.startsWith(existingCrontab) && crontabAfter.includes(`# BEGIN RotaPress scheduled tasks for ${data}`) &&
    (crontabAfter.match(/cron\.curl/gu) ?? []).length === 1 &&
    crontabAfter.includes(`* * * * * "${process.execPath}" "${join(site, "rotapress.mjs")}" update --scheduled --data "${data}"`),
  "installer adds both scheduled tasks after the owner's consent, once, keeping every other line");
  const settings = parseEnv(readFileSync(join(data, "rotapress.env"), "utf8"));
  const runtimeUrl = new URL(settings.DATABASE_URL);
  const migratorUrl = new URL(parseEnv(readFileSync(join(data, "migrator.env"), "utf8")).MIGRATION_DATABASE_URL);
  check(runtimeUrl.username === "rpcheck1_rotapressapp" && migratorUrl.username === "rpcheck1_rotapressmigrator",
    "generated accounts carry the hosting prefix");
  const created = readFileSync(standIn.FAKE_UAPI_LOG, "utf8").split("\n").filter((line) => line.includes('"func":"create_database"'));
  check(created.length === 1 && decodeURIComponent(migratorUrl.password) === saved.accounts.migrator.password,
    "retry keeps the database and the password saved before the refusal");
  const passwords = [decodeURIComponent(runtimeUrl.password), decodeURIComponent(migratorUrl.password)];
  const diagnostics = readFileSync(join(data, "install-progress.json"), "utf8");
  const setupClaim = readFileSync(join(data, "setup-link.txt"), "utf8").trim().split("#setup=")[1];
  check(passwords.every((password) => password.length >= 40 && !done.includes(password) && !review.includes(password) && !diagnostics.includes(password)) &&
    !diagnostics.includes(setupClaim) && !diagnostics.includes(fields.smtpPassword),
  "installer pages and progress hold no generated passwords, setup link or email secret");
  check(!JSON.stringify(settings).includes("rotapressmigrator"), "website settings hold only the restricted account");
  // The email account is in the database, sealed with the installation's key; no file holds its password.
  const [mail] = await admin.query("SELECT organization_id AS club, source, is_default AS inUse, secret FROM `rpcheck1_rotapress`.email_connection");
  check(!readFileSync(join(data, "rotapress.env"), "utf8").includes(fields.smtpPassword) &&
    ["EMAIL_PROVIDER", "SMTP_HOST", "SMTP_PASSWORD"].every((key) => !(key in settings)) && mail.length === 1 &&
    mail[0].club === null && mail[0].source === "installation" && Number(mail[0].inUse) === 1 && !String(mail[0].secret).includes(fields.smtpPassword),
  "installer saves the email account encrypted in the database, not in the settings file");
  const grants = (await admin.query("SHOW GRANTS FOR ?@'%'", ["rpcheck1_rotapressapp"]))[0].map((row) => String(Object.values(row)[0]));
  check(grants.some((grant) => grant.startsWith("GRANT SELECT, INSERT, UPDATE, DELETE ON `rpcheck1\\_rotapress`.*")) &&
    !grants.some((grant) => grant.includes("ALL PRIVILEGES")), "website account holds data access only");
  const provisioning = readFileSync(join(data, "provisioning.json"), "utf8");
  check(passwords.every((password) => !provisioning.includes(password)), "provisioning record keeps no passwords after installation");
  await server.exited;
  pass("installer closes after installation");

  server = start(data);
  const health = await waitFor("/api/health", (response) => response.status === 200, 240);
  check((await health.json()).status === "ok", "website starts on MariaDB with /api/health 200");
  const statusPage = async () => (await fetch(`${origin}/install`)).text();
  const before = await statusPage();
  check(before.includes("Installation status") && before.includes("Waiting for the scheduled task") &&
    before.includes("Waiting for the owner to finish setup") && !before.includes("rpcheck1_") && !before.includes(setupClaim),
  "status page shows the installation and a waiting scheduled task without account details");
  check(before.includes("RotaPress added it to Cron Jobs") && !before.includes("add the command shown at the end of the installer"),
    "status page says the installer added the task, without asking for it again or claiming it runs");
  // "Email a new setup link": the same answer for any address and the work after
  // the answer. The installer's link is minutes old, so it is kept; once older, a
  // link that cannot be emailed (no such SMTP server) still replaces nothing.
  const json = { "content-type": "application/json", origin: siteUrl };
  const ask = (email) => fetch(`${origin}/api/setup/link`, { method: "POST", headers: json, body: JSON.stringify({ email }) });
  const outcomes = () => (server.output.join("").match(/"event":"setup_link_requested","outcome":"[a-z]+"/gu) ?? [])
    .map((line) => line.split('"outcome":')[1].replaceAll('"', ""));
  const settled = async (count) => {
    for (let attempt = 0; outcomes().length < count && attempt < 60; attempt += 1) await new Promise((done) => setTimeout(done, 500));
    return outcomes();
  };
  const answers = [await ask("stranger@rotapress-example.org"), await ask(fields.ownerEmail.toUpperCase())];
  const bodies = await Promise.all(answers.map((answer) => answer.text()));
  check(before.includes("Email a new setup link") && answers.every((answer) => answer.status === 202) &&
    bodies[0] === bodies[1] && !bodies[0].includes(setupClaim), "status page offers a new setup link with one answer for every address",
  answers.map((answer) => answer.status).join(", "));
  const young = await settled(2);
  check([...young].sort().join() === "ignored,recent", "a setup link younger than ten minutes is kept", young.join(" "));
  await admin.query("UPDATE `rpcheck1_rotapress`.installation SET claim_expires_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 40 MINUTE)");
  const third = await ask(fields.ownerEmail);
  const all = await settled(3);
  const stillValid = await fetch(`${origin}/api/setup/claim`, { method: "POST", headers: json, body: JSON.stringify({ claim: setupClaim }) });
  const logs = server.output.join("");
  check(third.status === 202 && all[2] === "undelivered" &&
    stillValid.status === 200 && readFileSync(join(data, "setup-link.txt"), "utf8").includes(setupClaim) &&
    !logs.includes(fields.ownerEmail) && !logs.includes("stranger@") && !logs.includes("#setup="),
  "an undeliverable setup link email keeps the installer's link and logs no address or link", `${all.join(" ")}; claim ${stillValid.status}`);
  const cron = readFileSync(join(data, "cron.curl"), "utf8");
  const cronKey = /Bearer ([A-Za-z0-9_-]{43})/u.exec(cron)?.[1];
  const jobs = await fetch(`${origin}/api/jobs`, { method: "POST", headers: { authorization: `Bearer ${cronKey}` } });
  check(jobs.status === 204, "cron endpoint runs the scheduled jobs");
  const after = await statusPage();
  check(after.includes("The scheduled task last ran") && !after.includes(cronKey), "status page shows that the scheduled task ran");
  const refused = await fetch(`${origin}/api/jobs`, { method: "POST", headers: { authorization: `Bearer ${randomBytes(32).toString("base64url")}` } });
  check(refused.status === 401, "cron endpoint refuses another key");
  const setup = await fetch(`${origin}/setup`, { redirect: "manual" });
  check(setup.status < 500, "setup page responds", `status ${setup.status}`);
  const status = JSON.parse(cli(data, ["status"]));
  check(status.installed && status.database === "current", "status reports a current database");
  const backup = JSON.parse(cli(data, ["backup"]));
  check(existsSync(join(backup.folder, "manifest.json")), "backup writes database, uploads and keys", `${backup.tables} tables`);
  // Settings → Backups: the website writes the request; the scheduled task's run
  // makes the backup (its update check fails quietly against a closed loopback feed).
  writeFileSync(join(data, "backup-request.json"), JSON.stringify({ id: randomUUID(), action: "backup", requestedAt: new Date().toISOString() }));
  cli(data, ["update", "--scheduled", "--data", data], { ROTAPRESS_UPDATE_FEED: "http://127.0.0.1:9/" });
  const backupStatus = JSON.parse(readFileSync(join(data, "backup-status.json"), "utf8"));
  const requested = listBackups(join(data, "backups")).find((entry) => entry.reason === "owner");
  check(backupStatus.lastResult?.outcome === "created" && backupStatus.running === null && Boolean(requested) &&
    !existsSync(join(data, "backup-request.json")), "scheduled task makes the backup requested in Settings", backupStatus.lastResult?.message);
  // The owner's download, extracted as File Manager would, is what the restore below uses.
  const downloads = join(work, "download");
  mkdirSync(downloads);
  const download = await backupArchive(join(data, "backups"), requested.name);
  await pipeline(download.stream, createWriteStream(join(downloads, download.filename)));
  execFileSync("tar", ["-xzf", download.filename], { cwd: downloads, windowsHide: true });
  const extracted = join(downloads, download.filename.replace(/\.tar\.gz$/u, ""));
  const downloadedSettings = readFileSync(join(extracted, "settings", "rotapress.env"), "utf8");
  check(!existsSync(join(extracted, "settings", "migrator.env")) && !downloadedSettings.includes("DATABASE_URL") &&
    !downloadedSettings.includes(decodeURIComponent(runtimeUrl.password)) && downloadedSettings.includes("BETTER_AUTH_SECRET"),
  "backup download keeps the keys a restore needs, without the installer account or database password");
  // The email account travels encrypted in the database copy; the key that opens it is in the settings (restore needs both).
  const everything = readdirSync(extracted, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8")).join("\n");
  check(downloadedSettings.includes("INTEGRATION_ENCRYPTION_KEY") && everything.includes("email_connection") &&
    !everything.includes(fields.smtpPassword), "backup download holds the email account only encrypted, with the key a restore needs");
  server.child.kill();
  await server.exited;

  const second = await provision("rpcheck2_");
  const restored = join(work, "restored");
  const restore = JSON.parse(cli(restored, ["restore", extracted], {
    ROTAPRESS_RESTORE_MIGRATOR_URL: second.migratorUrl, ROTAPRESS_RESTORE_RUNTIME_URL: second.runtimeUrl,
  }));
  check(restore.tables === backup.tables, "restore of the downloaded backup loads every table into a fresh database");
  // A download leaves out sign-in sessions, codes and connection tokens: everyone signs in again.
  const [original, copy] = [await counts("rpcheck1_rotapress"), await counts(second.database)];
  const club = (all) => Object.fromEntries(Object.entries(all).filter(([table]) => !withheldTables.has(table)));
  check(JSON.stringify(club(original)) === JSON.stringify(club(copy)) && [...withheldTables].every((table) => copy[table] === 0),
    "restored row counts match the original, without sessions, codes or connection tokens");
  let refusal = "";
  try {
    cli(restored, ["restore", extracted], { ROTAPRESS_RESTORE_MIGRATOR_URL: second.migratorUrl, ROTAPRESS_RESTORE_RUNTIME_URL: second.runtimeUrl });
  } catch (error) {
    refusal = String(error.stderr ?? "");
  }
  check(/Nothing was changed/u.test(refusal), "restore refuses to overwrite an installation");
  server = start(restored);
  await waitFor("/api/health", (response) => response.status === 200, 240);
  pass("restored website starts with /api/health 200");
  const upgrade = JSON.parse(cli(restored, ["upgrade", "--no-backup"]));
  check(Array.isArray(upgrade.applied) && upgrade.applied.length === 0, "upgrade with no pending migrations changes nothing");
  server.child.kill();
  await server.exited;
  // Restores from the browser, as an owner without Terminal would (after owner setup: see check_restore.mjs).
  await rehearseInstallerRestore({ archive: join(downloads, download.filename), filename: download.filename,
    data: join(work, "restored-in-browser"), sourceData: data, siteUrl, origin, admin, start, provision, counts, check, pass, waitFor, waitForPage });

  // Automatic updates through the real updater command, which runs the new
  // release's activation (shared with the Deploy dev workflow).
  await rehearseUpdates({ release, site, work, dataDir: restored, environment, origin, check, waitFor, servers,
    admin, database: second.database });
  console.log(JSON.stringify({ release: name, steps }, null, 2));
} catch (error) {
  console.log(JSON.stringify({ steps, failed: error instanceof Error ? error.message : "unknown failure" }, null, 2));
  for (const server of servers) server.kill();
  process.exitCode = 1;
} finally {
  for (const server of servers) server.kill();
  for (const prefix of Object.keys(accounts)) await drop(prefix).catch(() => undefined);
  await admin.end();
  writeFileSync(join(root, ".local", "release-check", "last.json"), `${JSON.stringify({ at: new Date().toISOString(), steps }, null, 2)}\n`);
  if (!values.keep) rmSync(work, { recursive: true, force: true });
}
