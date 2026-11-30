import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import mysql from "mysql2/promise";

/*
 * Rehearses a shared-hosting installation of a built release on the local MariaDB
 * container (node scripts/pnpm.mjs mariadb:prepare), with cPanel-shaped database
 * accounts: installer, website start, health, cron, status, backup, a fresh
 * restore and refusals. Synthetic data only; servers bind to loopback; generated
 * credentials are never printed. Usage: node scripts/pnpm.mjs release:check [--keep]
 */

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { values } = parseArgs({ options: { keep: { type: "boolean", default: false } } });
const release = readdirSync(join(root, ".local", "release"))
  .filter((name) => /^rotapress-.+-mariadb$/u.test(name))
  .map((name) => join(root, ".local", "release", name))
  .sort()
  .at(-1);
if (!release) throw new Error("Build a release first: node scripts/release/build.mjs");
const work = join(root, ".local", "release-check", randomBytes(4).toString("hex"));
const site = join(work, "site");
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

const environment = (dataDir, extra = {}) => ({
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
  cpSync(release, site, { recursive: true, verbatimSymlinks: true });
  check(!existsSync(join(site, "node_modules")) && existsSync(join(site, "app", "next-server.js")), "release layout", "no root node_modules");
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
  const key = readFileSync(join(data, "install-key.txt"), "utf8").split(/\r?\n/u)[0];
  const wrong = await fetch(`${origin}/install/key`, { method: "POST", headers: form({}), body: form({ key: randomBytes(32).toString("base64url") }).body });
  check(wrong.status === 401, "installer refuses a wrong key");
  const accepted = await fetch(`${origin}/install/key`, { method: "POST", headers: form({}), body: form({ key }).body, redirect: "manual" });
  const cookie = accepted.headers.get("set-cookie")?.split(";")[0];
  check(accepted.status === 303 && Boolean(cookie), "installer accepts the one-time key");
  check(!existsSync(join(data, "install-key.txt")), "install key is removed after use");
  const formPage = await (await fetch(`${origin}/install`, { headers: { cookie } })).text();
  const csrf = /name="csrf" value="([^"]+)"/u.exec(formPage)?.[1];
  check(Boolean(csrf), "installer shows the settings form");
  const fields = {
    csrf, siteUrl, clubName: "Release Check Club", ownerEmail: "owner@rotapress-example.org", emailProvider: "smtp",
    senderEmail: "club@rotapress-example.org", smtpHost: "smtp.rotapress-example.org", smtpPort: "587",
    smtpUsername: "release-check", smtpPassword: randomBytes(12).toString("hex"),
  };
  const reviewed = await fetch(`${origin}/install/settings`, { method: "POST", headers: { ...form({}), cookie }, body: form(fields).body });
  const review = await reviewed.text();
  const firstError = (html) => (/<li>([^<]+)<\/li>/u.exec(html) ?? [])[1] ?? "";
  check(reviewed.status === 200 && review.includes("Review your database") && review.includes("rpcheck1_rotapressapp"),
    "installer shows the database and accounts it will create", reviewed.status === 200 ? firstError(review) : `status ${reviewed.status}`);
  const manualView = await (await fetch(`${origin}/install?manual=1`, { headers: { cookie } })).text();
  check(manualView.includes("Connect your database"), "installer keeps the manual database option");
  const confirmCsrf = /name="csrf" value="([^"]+)"/u.exec(review)?.[1];
  const submitSetup = () => fetch(`${origin}/install/provision`, { method: "POST", headers: { ...form({}), cookie }, body: form({ csrf: confirmCsrf }).body });
  // cPanel refuses to create accounts (as without the feature); the retry continues.
  writeFileSync(standIn.FAKE_UAPI_DENY_FILE, "create_user");
  const denied = await submitSetup();
  const deniedPage = await denied.text();
  const saved = JSON.parse(readFileSync(join(data, "provisioning.json"), "utf8"));
  check(denied.status === 422 && deniedPage.includes("cPanel refused Mysql::create_user") && deniedPage.includes("trying again continues") &&
    deniedPage.includes("Prepared earlier by this installer") && !deniedPage.includes(saved.accounts.migrator.password),
    "installer reports a refused cPanel step without secrets", `status ${denied.status}: ${firstError(deniedPage)}`);
  writeFileSync(standIn.FAKE_UAPI_DENY_FILE, "");
  const installed = await submitSetup();
  const done = await installed.text();
  check(installed.status === 200 && done.includes("RotaPress is installed"), "installer creates the database and accounts, migrates and saves settings",
    installed.status === 200 ? "" : `status ${installed.status}: ${firstError(done)}`);
  const settings = parseEnv(readFileSync(join(data, "rotapress.env"), "utf8"));
  const runtimeUrl = new URL(settings.DATABASE_URL);
  const migratorUrl = new URL(parseEnv(readFileSync(join(data, "migrator.env"), "utf8")).MIGRATION_DATABASE_URL);
  check(runtimeUrl.username === "rpcheck1_rotapressapp" && migratorUrl.username === "rpcheck1_rotapressmigrator",
    "generated accounts carry the hosting prefix");
  const created = readFileSync(standIn.FAKE_UAPI_LOG, "utf8").split("\n").filter((line) => line.includes('"func":"create_database"'));
  check(created.length === 1 && decodeURIComponent(migratorUrl.password) === saved.accounts.migrator.password,
    "retry keeps the database and the password saved before the refusal");
  const passwords = [decodeURIComponent(runtimeUrl.password), decodeURIComponent(migratorUrl.password)];
  check(passwords.every((password) => password.length >= 40 && !done.includes(password) && !review.includes(password)),
    "installer pages show no generated passwords");
  check(!JSON.stringify(settings).includes("rotapressmigrator"), "website settings hold only the restricted account");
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
  const cron = readFileSync(join(data, "cron.curl"), "utf8");
  const cronKey = /Bearer ([A-Za-z0-9_-]{43})/u.exec(cron)?.[1];
  const jobs = await fetch(`${origin}/api/jobs`, { method: "POST", headers: { authorization: `Bearer ${cronKey}` } });
  check(jobs.status === 204, "cron endpoint runs the scheduled jobs");
  const refused = await fetch(`${origin}/api/jobs`, { method: "POST", headers: { authorization: `Bearer ${randomBytes(32).toString("base64url")}` } });
  check(refused.status === 401, "cron endpoint refuses another key");
  const setup = await fetch(`${origin}/setup`, { redirect: "manual" });
  check(setup.status < 500, "setup page responds", `status ${setup.status}`);
  const status = JSON.parse(cli(data, ["status"]));
  check(status.installed && status.database === "current", "status reports a current database");
  const backup = JSON.parse(cli(data, ["backup"]));
  check(existsSync(join(backup.folder, "manifest.json")), "backup writes database, uploads and keys", `${backup.tables} tables`);
  server.child.kill();
  await server.exited;

  const second = await provision("rpcheck2_");
  const restored = join(work, "restored");
  const restore = JSON.parse(cli(restored, ["restore", backup.folder], {
    ROTAPRESS_RESTORE_MIGRATOR_URL: second.migratorUrl, ROTAPRESS_RESTORE_RUNTIME_URL: second.runtimeUrl,
  }));
  check(restore.tables === backup.tables, "restore loads every table into a fresh database");
  const [original, copy] = [await counts("rpcheck1_rotapress"), await counts(second.database)];
  check(JSON.stringify(original) === JSON.stringify(copy), "restored row counts match the original");
  let refusal = "";
  try {
    cli(restored, ["restore", backup.folder], { ROTAPRESS_RESTORE_MIGRATOR_URL: second.migratorUrl, ROTAPRESS_RESTORE_RUNTIME_URL: second.runtimeUrl });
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

  // Automated deployment on the host (symlinks need Linux or macOS, as on cPanel).
  const name = release.split(/[\\/]/u).at(-1);
  if (process.platform === "win32")
    steps.push({ name: "deployment activation", status: "skipped", detail: "needs symlinks; CI runs it on Linux" });
  else {
    const appPath = join(work, "app-path");
    const stage = () => {
      const staged = join(appPath, "incoming", `extract.${randomBytes(3).toString("hex")}`, name);
      cpSync(release, staged, { recursive: true, verbatimSymlinks: true });
      return staged;
    };
    const deploy = (from, args) =>
      execFileSync(process.execPath, [join(from, "app", "scripts", "release", "deploy.mjs"), ...args],
        { env: environment(restored), encoding: "utf8", windowsHide: true });
    let staged = stage();
    const activated = JSON.parse(deploy(staged, ["activate", "--app-path", appPath, "--staged", staged]));
    const live = join(appPath, "releases", name);
    check(activated.activated === name && activated.applied.length === 0 && existsSync(join(live, "tmp", "restart.txt")),
      "deployment backs up, migrates, switches current and restarts");
    staged = stage();
    const again = JSON.parse(deploy(staged, ["activate", "--app-path", appPath, "--staged", staged]));
    check(again.unchanged === true && existsSync(join(live, "server.js")), "a repeated deployment keeps the live release");
    let refused = "";
    try {
      deploy(live, ["rollback", "--app-path", appPath]);
    } catch (error) {
      refused = String(error.stderr ?? "");
    }
    check(/no previous release/u.test(refused), "rollback refuses without a previous release");
  }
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
