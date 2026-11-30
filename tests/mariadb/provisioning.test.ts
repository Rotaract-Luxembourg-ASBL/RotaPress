import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import mysql, { type Connection } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { configureMariaDbSession, mariaDbConnectionOptions } from "../../db/mariadb/connection.mjs";
import { cpanelClient } from "../../scripts/release/cpanel.mjs";
import { probeDatabase } from "../../scripts/hosting/probe_database.mjs";
import { completeInstallation, prepareDatabase } from "../../scripts/release/install_steps.mjs";
import {
  applyProvisioning,
  finishProvisioning,
  planProvisioning,
} from "../../scripts/release/provisioning.mjs";
import { dataFiles, ensurePrivateDirectory } from "../../scripts/release/settings.mjs";

/* M06: the installer's cPanel provisioning, through a local uapi stand-in on real MariaDB 11.4. */

const prefix = "rptest_";
const names = { database: "rptest_rotapress", migrator: "rptest_rotapressmigrator", runtime: "rptest_rotapressapp" };
const address = "127.0.0.1:53306";
const stand = resolve("tests/release/fake-uapi.mjs");
let root: Connection;
let rootUrl: string;
let work: string;
let files: ReturnType<typeof dataFiles>;
const cpanel = cpanelClient(stand);

const calls = () =>
  readFileSync(join(work, "uapi.log"), "utf8").trim().split("\n").filter(Boolean)
    .map((line) => JSON.parse(line) as { func: string });
const record = () => JSON.parse(readFileSync(files.provisioning, "utf8"));
async function clean() {
  await root.query(`DROP DATABASE IF EXISTS \`${names.database}\``);
  for (const user of [names.migrator, names.runtime, "rptest_other"]) await root.query("DROP USER IF EXISTS ?@'%'", [user]);
}

beforeAll(async () => {
  const secrets = parseEnv(readFileSync(".local/mariadb.env", "utf8"));
  rootUrl = `mysql://root:${encodeURIComponent(secrets.MARIADB_ROOT_PASSWORD ?? "")}@127.0.0.1:53306`;
  root = await mysql.createConnection({ host: "127.0.0.1", port: 53306, user: "root", password: secrets.MARIADB_ROOT_PASSWORD });
});

beforeEach(async () => {
  await clean();
  work = mkdtempSync(join(resolve(".local"), "provisioning-"));
  files = dataFiles(join(work, "data"));
  ensurePrivateDirectory(files.directory);
  Object.assign(process.env, { FAKE_UAPI_ROOT_URL: rootUrl, FAKE_UAPI_PREFIX: prefix, FAKE_UAPI_LOG: join(work, "uapi.log"), FAKE_UAPI_DENY: "" });
  return async () => {
    await clean();
    rmSync(work, { recursive: true, force: true });
  };
});

afterAll(async () => {
  await root?.end();
});

describe("M06 automatic database setup through cPanel UAPI", () => {
  it("creates the database and both accounts with exact privileges, then resumes without new accounts or passwords", async () => {
    const plan = await planProvisioning(cpanel, files);
    expect(plan).toMatchObject({ prefix, names, database: { action: "create" }, problems: [] });
    const urls = await applyProvisioning(cpanel, files, plan, { address });
    const problems: string[] = [];
    await probeDatabase((id, status, detail) => {
      if (status === "fail") problems.push(`${id}: ${detail}`);
    }, urls);
    expect(problems).toEqual([]); // includes cPanel's escaped grant `rptest\_rotapress`
    const [grants] = await root.query("SHOW GRANTS FOR ?@'%'", [names.runtime]);
    expect(JSON.stringify(grants)).toContain("GRANT SELECT, INSERT, UPDATE, DELETE ON `rptest\\\\_rotapress`.*");
    const again = await planProvisioning(cpanel, files);
    expect(again.database.action).toBe("resume");
    expect(again.accounts.migrator).toMatchObject({ exists: true, ours: true });
    expect(await applyProvisioning(cpanel, files, again, { address })).toEqual(urls);
    expect(calls().filter((call) => call.func === "create_user")).toHaveLength(2);
    expect(calls().filter((call) => call.func === "create_database")).toHaveLength(1);
    finishProvisioning(files);
    expect(JSON.stringify(record())).not.toContain(new URL(urls.runtimeUrl).password);
  });

  it("reuses an existing empty database only after explicit approval and an emptiness check", async () => {
    await root.query(`CREATE DATABASE \`${names.database}\``);
    const plan = await planProvisioning(cpanel, files);
    expect(plan).toMatchObject({ database: { action: "reuse", inspected: true }, problems: [] });
    await expect(applyProvisioning(cpanel, files, plan, { address })).rejects.toThrow("Confirm that RotaPress may use");
    expect(calls().some((call) => call.func === "create_user")).toBe(false);
    await applyProvisioning(cpanel, files, plan, { address, reuseApproved: true });
    expect(record().database).toMatchObject({ reuseApproved: true, verifiedEmpty: true });
    expect(calls().some((call) => call.func === "create_database")).toBe(false);
  });

  it("does not offer a database that already holds tables, and changes nothing", async () => {
    await root.query(`CREATE DATABASE \`${names.database}\``);
    await root.query(`CREATE TABLE \`${names.database}\`.club_notes (id int primary key)`);
    const plan = await planProvisioning(cpanel, files);
    expect(plan.problems.join(" ")).toContain("already holds 1 tables or other objects");
    await expect(applyProvisioning(cpanel, files, plan, { address, reuseApproved: true })).rejects.toThrow("already holds");
    // Only the read-only inspection ran: no account, grant or database was created.
    expect(calls().map((call) => call.func).sort()).toEqual([
      "dump_database_schema", "get_restrictions", "list_databases", "list_users",
    ]);
  });

  it("stops at a database that is not empty when cPanel cannot show its contents, and leaves it unchanged", async () => {
    process.env.FAKE_UAPI_DENY = "dump_database_schema";
    await root.query(`CREATE DATABASE \`${names.database}\``);
    await root.query(`CREATE TABLE \`${names.database}\`.club_notes (id int primary key)`);
    await root.query(`INSERT INTO \`${names.database}\`.club_notes VALUES (1)`);
    const plan = await planProvisioning(cpanel, files);
    expect(plan).toMatchObject({ database: { action: "reuse", inspected: false }, problems: [] });
    await expect(applyProvisioning(cpanel, files, plan, { address, reuseApproved: true })).rejects.toThrow("is not empty");
    const [rows] = await root.query(`SELECT id FROM \`${names.database}\`.club_notes`);
    expect(rows).toEqual([{ id: 1 }]);
    const [grants] = await root.query("SHOW GRANTS FOR ?@'%'", [names.migrator]);
    expect(JSON.stringify(grants)).not.toContain("rptest\\\\_rotapress");
  });

  it("refuses accounts and databases it did not create, without changing them", async () => {
    await root.query("CREATE USER ?@'%' IDENTIFIED BY 'OtherPassword123'", [names.runtime]);
    let plan = await planProvisioning(cpanel, files);
    expect(plan.problems.join(" ")).toContain(`${names.runtime} already exists`);
    await expect(applyProvisioning(cpanel, files, plan, { address })).rejects.toThrow("already exists");
    const [databases] = await root.query("SHOW DATABASES LIKE 'rptest%'");
    expect(databases).toEqual([]);
    const other = await mysql.createConnection({ host: "127.0.0.1", port: 53306, user: names.runtime, password: "OtherPassword123" });
    await other.end(); // its password still works
    await root.query("DROP USER ?@'%'", [names.runtime]);
    await root.query(`CREATE DATABASE \`${names.database}\``);
    await root.query("CREATE USER 'rptest_other'@'%' IDENTIFIED BY 'OtherPassword123'");
    await root.query("GRANT SELECT ON `rptest\\_rotapress`.* TO 'rptest_other'@'%'");
    plan = await planProvisioning(cpanel, files);
    expect(plan.problems.join(" ")).toContain("already gives access to rptest_other");
  });

  it("reports refused provisioning without secrets and resumes once it is allowed", async () => {
    process.env.FAKE_UAPI_DENY = "create_user";
    const plan = await planProvisioning(cpanel, files);
    const failure = await applyProvisioning(cpanel, files, plan, { address }).catch((error: Error) => error);
    expect(String(failure)).toContain("You do not have the feature");
    const recorded = record();
    expect(recorded.database).toMatchObject({ created: true });
    expect(String(failure)).not.toContain(recorded.accounts.migrator.password);
    process.env.FAKE_UAPI_DENY = "";
    const resumed = await planProvisioning(cpanel, files);
    expect(resumed.database.action).toBe("resume");
    const urls = await applyProvisioning(cpanel, files, resumed, { address });
    expect(new URL(urls.migratorUrl).password).toBe(recorded.accounts.migrator.password);
    expect(calls().filter((call) => call.func === "create_database")).toHaveLength(1);
  });

  it("completes the installation after an interrupted migration; the website account can replace the setup claim only", async () => {
    const urls = await applyProvisioning(cpanel, files, await planProvisioning(cpanel, files), { address });
    const site = {
      appUrl: "https://club.rotapress-example.org",
      ownerEmail: "owner@rotapress-example.org",
      emailSettings: { EMAIL_PROVIDER: "smtp", EMAIL_FROM_NAME: "Fictional Club", EMAIL_FROM_ADDRESS: "club@rotapress-example.org" },
    };
    await expect(prepareDatabase({ ...site, ...urls }, async () => {
      throw new Error("Synthetic interruption");
    })).rejects.toThrow("Synthetic interruption");
    const { failed, result } = await completeInstallation(files, site, urls);
    expect(failed).toEqual([]);
    expect(result?.cron).toContain("cron.curl");
    const [rows] = await root.query(`SELECT nominated_email AS email FROM \`${names.database}\`.installation`);
    expect(rows).toEqual([{ email: "owner@rotapress-example.org" }]);
    expect(readFileSync(files.runtime, "utf8")).toContain(names.runtime);
    expect(readFileSync(files.runtime, "utf8")).not.toContain(names.migrator);

    // "Email a new setup link" runs as the website with the installer's grants:
    // it may replace the open claim, but never create or remove the installation.
    const website = await mysql.createConnection(mariaDbConnectionOptions(urls.runtimeUrl));
    try {
      await configureMariaDbSession(website);
      const hash = "b".repeat(64);
      const [replaced] = await website.query(
        `UPDATE installation SET claim_hash = ?, claim_expires_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR)
         WHERE id = 1 AND completed_at IS NULL`,
        [hash],
      );
      expect(replaced).toMatchObject({ affectedRows: 1 });
      const [claims] = await root.query(`SELECT claim_hash AS hash FROM \`${names.database}\`.installation`);
      expect(claims).toEqual([{ hash }]);
      await expect(website.query("DELETE FROM installation")).rejects.toThrow(/Protected RotaPress record/u);
      await expect(website.query(
        "INSERT INTO installation (id, claim_hash, nominated_email, claim_expires_at) VALUES (2, ?, 'other@rotapress-example.org', UTC_TIMESTAMP(3))",
        [hash],
      )).rejects.toThrow(/Protected RotaPress record/u);
    } finally {
      await website.end();
    }
  }, 180_000);
});
