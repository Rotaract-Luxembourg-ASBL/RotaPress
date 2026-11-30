import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { statSync } from "node:fs";
import { parseEnv } from "node:util";
import mysql, { type Connection } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cpanelClient, processesArePrivate } from "../../scripts/release/cpanel.mjs";
import {
  accountResults,
  httpsCheck,
  mariaDbCheck,
  mariaDbGreeting,
  nodeCheck,
  publicAddress,
  publicHostName,
  runHostingChecks,
  storageCheck,
} from "../../scripts/release/hosting_checks.mjs";
import { failureMessage, InstallBusy, readJob, startJob } from "../../scripts/release/install_job.mjs";
import { dataFiles, ensurePrivateDirectory } from "../../scripts/release/settings.mjs";

/* M07: "Check your hosting" and installation progress, on real MariaDB 11.4 and the local uapi stand-in. */

const prefix = "rpcheck_";
const names = { database: "rpcheck_rotapress", migrator: "rpcheck_rotapressmigrator", runtime: "rpcheck_rotapressapp" };
const cpanel = cpanelClient(resolve("tests/release/fake-uapi.mjs"));
let root: Connection;
let work: string;
let files: ReturnType<typeof dataFiles>;

async function clean() {
  await root.query("DROP DATABASE IF EXISTS rpcheck_other");
  await root.query(`DROP DATABASE IF EXISTS \`${names.database}\``);
  for (const user of [names.migrator, names.runtime]) await root.query("DROP USER IF EXISTS ?@'%'", [user]);
}

beforeAll(async () => {
  const secrets = parseEnv(readFileSync(".local/mariadb.env", "utf8"));
  root = await mysql.createConnection({ host: "127.0.0.1", port: 53306, user: "root", password: secrets.MARIADB_ROOT_PASSWORD });
  process.env.FAKE_UAPI_ROOT_URL = `mysql://root:${encodeURIComponent(secrets.MARIADB_ROOT_PASSWORD ?? "")}@127.0.0.1:53306`;
});
beforeEach(async () => {
  await clean();
  work = mkdtempSync(join(tmpdir(), "rotapress-checks-"));
  files = dataFiles(join(work, "data"));
  ensurePrivateDirectory(files.directory);
  Object.assign(process.env, { FAKE_UAPI_PREFIX: prefix, FAKE_UAPI_DENY: "", FAKE_UAPI_MAX_DATABASES: "" });
  return async () => {
    await clean();
    rmSync(work, { recursive: true, force: true });
  };
});
afterAll(async () => {
  await root?.end();
});

describe("M07 hosting checks", () => {
  it("reads the MariaDB version from the server greeting without signing in", async () => {
    const greeting = await mariaDbGreeting("127.0.0.1:53306");
    expect(greeting.version).toMatch(/^11\.4\.\d+-MariaDB/u);
    expect(await mariaDbCheck("127.0.0.1:53306")).toMatchObject({ status: "pass" });
    expect((await mariaDbGreeting("127.0.0.1:1", 2000)).error).toBeTruthy();
    const greet = (version: string) => async () => ({ version });
    expect(await mariaDbCheck("x:1", { greet: greet("8.0.39") })).toMatchObject({ status: "attention", blocks: "install" });
    expect(await mariaDbCheck("x:1", { greet: greet("10.6.18-MariaDB") })).toMatchObject({ status: "attention", blocks: "install" });
    const missing = await mariaDbCheck("db.internal:3306", { greet: async () => ({ error: "ECONNREFUSED" }) });
    expect(missing).toMatchObject({ status: "unavailable" });
    expect(missing.summary).not.toContain("db.internal"); // The address is shown only after the key.
    expect(missing.action).toContain("ROTAPRESS_DATABASE_ADDRESS");
  });

  it("explains the Node.js version and private storage with actions in the panel", () => {
    expect(nodeCheck("24.21.0")).toMatchObject({ status: "pass" });
    expect(nodeCheck("22.11.0")).toMatchObject({ status: "attention", blocks: "install" });
    expect(nodeCheck("22.11.0").action).toContain("Setup Node.js App");
    expect(storageCheck(files)).toMatchObject({ status: "pass" });
    const free = (bytes: number) => () => ({ bavail: bytes, bsize: 1 });
    expect(storageCheck(files, { statfs: free(50 * 2 ** 20) })).toMatchObject({ status: "attention", blocks: "install" });
    expect(storageCheck(files, { statfs: free(500 * 2 ** 20) })).toMatchObject({ status: "attention", blocks: undefined });
    expect(storageCheck(files, { quota: { usedMb: 10_200, limitMb: 10_240 } })).toMatchObject({ status: "attention", blocks: "install" });
    expect(storageCheck(files, { statfs: () => { throw new Error("no statfs"); } })).toMatchObject({ status: "unavailable" });
  });

  it("detects whether other hosting accounts can see this account's processes", () => {
    const proc = join(work, "proc");
    mkdirSync(join(proc, "101"), { recursive: true });
    const loginDefs = join(work, "login.defs");
    writeFileSync(loginDefs, "UID_MIN 0\n");
    const owner = statSync(join(proc, "101")).uid;
    expect(processesArePrivate({ platform: "linux", uid: owner, proc, loginDefs })).toBe(true);
    expect(processesArePrivate({ platform: "linux", uid: owner + 4242, proc, loginDefs })).toBe(false);
    expect(processesArePrivate({ platform: "win32", uid: null, proc, loginDefs })).toBe(true);
  });

  it("proves HTTPS only for this installer on a public name, and never fetches private addresses", async () => {
    expect(publicHostName("club.example.org")).toBe("club.example.org");
    for (const host of ["127.0.0.1:3000", "localhost", "club.local", "[::1]", "10.0.0.1", "club.example.org:8443"])
      expect(publicHostName(host)).toBeNull();
    for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"])
      expect(publicAddress(address)).toBe(false);
    expect(publicAddress("141.98.26.4")).toBe(true);
    const signing = "synthetic-installer-secret-000000000000000000";
    const { httpsToken } = await import("../../scripts/release/hosting_checks.mjs");
    const echo = async (url: string) => httpsToken(signing, new URL(url).searchParams.get("n") ?? "");
    expect(await httpsCheck("club.rotapress-example.org", signing, { fetchText: echo })).toMatchObject({ status: "pass" });
    expect(await httpsCheck("club.rotapress-example.org", signing, { fetchText: async () => "another site" }))
      .toMatchObject({ status: "attention", blocks: "install" });
    const failing = (code: string) => async () => { throw Object.assign(new Error(code), { code }); };
    const certificate = await httpsCheck("club.rotapress-example.org", signing, { fetchText: failing("DEPTH_ZERO_SELF_SIGNED_CERT") });
    expect(certificate).toMatchObject({ status: "attention", blocks: "install" });
    expect(certificate.action).toContain("Run AutoSSL");
    expect(await httpsCheck("club.rotapress-example.org", signing, { fetchText: failing("PRIVATE_ADDRESS") })).toMatchObject({ status: "unavailable" });
    expect(await httpsCheck("127.0.0.1:3000", signing)).toMatchObject({ status: "unavailable" });
  });

  it("reads the prefix, limits, quotas and existing resources through cPanel", async () => {
    let result = await accountResults(cpanel, files);
    expect(result.account).toMatchObject({ status: "pass" });
    expect(result.account.summary).toContain(`Your account prefix is ${prefix}`);
    expect(result.conflicts).toMatchObject({ status: "pass" });
    expect(result.diskQuota).toEqual({ usedMb: 240.5, limitMb: 10240 });
    await root.query("CREATE DATABASE rpcheck_other");
    process.env.FAKE_UAPI_MAX_DATABASES = "1";
    result = await accountResults(cpanel, files);
    expect(result.account).toMatchObject({ status: "attention", blocks: "automatic" });
    expect(result.account.summary).toContain("all of them are in use");
    process.env.FAKE_UAPI_MAX_DATABASES = "";
    await root.query("CREATE USER ?@'%' IDENTIFIED BY 'SomeoneElses-Password-1'", [names.migrator]);
    result = await accountResults(cpanel, files);
    expect(result.conflicts).toMatchObject({ status: "attention", blocks: "automatic" });
    expect(result.conflicts.summary).toContain(`${names.migrator} already exists`);
    await root.query("DROP USER ?@'%'", [names.migrator]);
    await root.query(`CREATE DATABASE \`${names.database}\``);
    result = await accountResults(cpanel, files);
    expect(result.conflicts).toMatchObject({ status: "attention", blocks: undefined });
    expect(result.conflicts.summary).toContain("holds no tables");
    process.env.FAKE_UAPI_DENY = "get_restrictions";
    result = await accountResults(cpanel, files);
    expect(result.account).toMatchObject({ status: "unavailable" });
    expect(result.refused).toContain("cPanel refused Mysql::get_restrictions");
    process.env.FAKE_UAPI_DENY = "";
    process.env.FAKE_UAPI_CRASH = "get_restrictions";
    result = await accountResults(cpanel, files);
    expect(result.refused).toBe("cPanel did not answer Mysql::get_restrictions (2: uapi: synthetic failure before answering).");
    process.env.FAKE_UAPI_CRASH = "";
    expect((await accountResults(null, files)).account).toMatchObject({ status: "unavailable" });
  });

  it("shows no account details before the install key", async () => {
    const seen: Record<string, { summary: string }> = {};
    const context = { files, env: { ROTAPRESS_UAPI: resolve("tests/release/fake-uapi.mjs") }, address: "127.0.0.1:53306", host: "127.0.0.1:3000", signing: "x".repeat(43) };
    const outcome = await runHostingChecks("server", context, (id: string, result: { summary: string }) => { seen[id] = result; });
    expect(Object.keys(seen).sort()).toEqual(["cpanel", "https", "isolation", "mariadb", "node", "storage"]);
    expect(JSON.stringify(seen)).not.toContain(prefix);
    expect(outcome).toEqual({ plan: null, mode: null });
    const full = await runHostingChecks("full", context, (id: string, result: { summary: string }) => { seen[id] = result; });
    expect(full.mode).toBe("automatic");
    expect(seen.account?.summary).toContain(prefix);
    process.env.FAKE_UAPI_DENY = "get_restrictions";
    const refused = await runHostingChecks("full", context, (id: string, result: { summary: string }) => { seen[id] = result; });
    expect(refused.mode).toBe("manual");
    expect(seen.cpanel).toMatchObject({ status: "attention", blocks: "automatic" });
    expect(seen.cpanel?.summary).toContain("refused RotaPress");
    // As on Krystal: uapi exists but cannot run from the application's sandbox.
    process.env.FAKE_UAPI_DENY = "";
    process.env.FAKE_UAPI_CRASH = "get_restrictions";
    await runHostingChecks("full", context, (id: string, result: { summary: string }) => { seen[id] = result; });
    process.env.FAKE_UAPI_CRASH = "";
    expect(seen.cpanel).toMatchObject({ status: "attention", blocks: "automatic" });
    expect(seen.cpanel?.summary).toContain("cannot run from Node.js applications here");
    expect(seen.cpanel?.summary).not.toContain("apitool");
    expect((seen.cpanel as { detail?: string }).detail).toContain("synthetic failure before answering");
  });
});

describe("M07 installation progress", () => {
  it("records each step, sanitizes failures and refuses a second job", async () => {
    const { finished } = startJob(files, { kind: "manual" }, async (step) => {
      await step("check", async () => undefined);
      await step("migrate", async () => {
        throw Object.assign(new Error("Access denied for user 'rpcheck_rotapressmigrator'@'%' (password: YES)"), { code: "ER_ACCESS_DENIED_ERROR" });
      });
      return {};
    });
    expect(() => startJob(files, { kind: "manual" }, async () => ({}))).toThrow(InstallBusy);
    const job = await finished;
    expect(job.steps.map((item: { status: string }) => item.status)).toEqual(["done", "failed", "pending", "pending"]);
    expect(job.failure?.messages).toEqual(["The database refused the account name or password. (ER_ACCESS_DENIED_ERROR)"]);
    expect(readFileSync(files.progress, "utf8")).not.toContain("rpcheck_rotapressmigrator");
    expect(failureMessage(new Error("RotaPress refusal"))).toBe("RotaPress refusal");
    const again = startJob(files, { kind: "manual" }, async () => ({ appUrl: "https://club.rotapress-example.org" }));
    expect((await again.finished).state).toBe("succeeded");
  });

  it("reads a job whose process stopped as interrupted, and lets a retry start at once", async () => {
    writeFileSync(files.progress, JSON.stringify({
      id: "stopped", kind: "automatic", pid: 2 ** 22 + 17, state: "running",
      startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), failure: null, result: null,
      steps: [{ id: "database", label: "Create the database", status: "done" }, { id: "accounts", label: "Create the two database accounts", status: "running" }],
    }));
    writeFileSync(files.lock, `${2 ** 22 + 17} ${new Date().toISOString()}\n`);
    const job = readJob(files);
    expect(job?.state).toBe("interrupted");
    expect(job?.failure?.messages[0]).toContain("interrupted during “Create the two database accounts”");
    expect(job?.failure?.advice).toContain("Anything already created is kept");
    const retry = startJob(files, { kind: "manual" }, async () => ({}));
    expect((await retry.finished).state).toBe("succeeded");
  });
});

describe("M07 owner email from the installer", () => {
  const key = "re_synthetic_key_1234567890";
  const resend = { ownerEmail: "owner@rotapress-example.org", appUrl: "https://club.rotapress-example.org",
    emailSettings: { EMAIL_PROVIDER: "resend", EMAIL_FROM_NAME: "Fictional Club", EMAIL_FROM_ADDRESS: "club@rotapress-example.org", RESEND_API_KEY: key } };
  const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

  it("reports Resend's answer in plain words and never the key", async () => {
    const { sendSetupEmail, sendTestEmail } = await import("../../scripts/release/owner_email.mjs");
    let sent = "";
    const accepted = await sendTestEmail(resend, { fetchFn: async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return new Response('{"id":"synthetic"}', { status: 200 });
    } });
    expect(accepted).toEqual({ ok: true, message: "Resend accepted the email to owner@rotapress-example.org. Check that inbox (and its spam folder)." });
    expect(sent).toContain('"to":["owner@rotapress-example.org"]');
    expect(await sendTestEmail(resend, { fetchFn: answer(401, { message: "API key is invalid" }) }))
      .toEqual({ ok: false, message: "Resend did not accept this API key: API key is invalid" });
    const unverified = await sendTestEmail(resend, { fetchFn: answer(403, { message: `The rotapress-example.org domain is not verified (${key}).` }) });
    expect(unverified.message).toContain("domain is not verified");
    expect(unverified.message).not.toContain(key);
    expect(await sendTestEmail(resend, { fetchFn: async () => { throw new Error("offline"); } }))
      .toMatchObject({ ok: false, message: "RotaPress could not reach Resend from this server. Try again in a minute." });
    let setupBody = "";
    await sendSetupEmail(resend, "https://club.rotapress-example.org/setup#setup=synthetic-claim", { fetchFn: async (_url: string, init: RequestInit) => {
      setupBody = String(init.body);
      return new Response("{}", { status: 200 });
    } });
    expect(setupBody).toContain("Set up Fictional Club on RotaPress");
    expect(setupBody).toContain("https://club.rotapress-example.org/setup#setup=synthetic-claim");
    // An expired link has a way back without Terminal: the status page emails a new one.
    expect(setupBody).toContain("If it expires, open https://club.rotapress-example.org/install and choose Email a new setup link.");
  });

  it("sends over SMTP only to a public address and explains refusals", async () => {
    const { sendTestEmail } = await import("../../scripts/release/owner_email.mjs");
    const smtp = { ...resend, emailSettings: { EMAIL_PROVIDER: "smtp", EMAIL_FROM_NAME: "Fictional Club", EMAIL_FROM_ADDRESS: "club@rotapress-example.org",
      SMTP_HOST: "smtp.rotapress-example.org", SMTP_PORT: "587", SMTP_USERNAME: "club", SMTP_PASSWORD: "synthetic-smtp-password" } };
    let options: Record<string, unknown> = {};
    const transport = (behaviour: () => Promise<unknown>) => (given: Record<string, unknown>) => {
      options = given;
      return { sendMail: behaviour, close: () => undefined };
    };
    const resolve = async () => [{ address: "141.98.26.4" }];
    expect(await sendTestEmail(smtp, { resolve, createTransport: transport(async () => ({})) })).toMatchObject({ ok: true });
    expect(options).toMatchObject({ host: "141.98.26.4", port: 587, secure: false, requireTLS: true, tls: { servername: "smtp.rotapress-example.org", rejectUnauthorized: true } });
    const refused = await sendTestEmail(smtp, { resolve, createTransport: transport(async () => { throw Object.assign(new Error("535 synthetic-smtp-password"), { code: "EAUTH" }); }) });
    expect(refused).toEqual({ ok: false, message: "The SMTP server refused the username or password." });
    expect(await sendTestEmail(smtp, { resolve: async () => [{ address: "10.0.0.5" }], createTransport: transport(async () => ({})) }))
      .toEqual({ ok: false, message: "The SMTP server name does not lead to a public address." });
  });
});

describe("M07 database names for the manual path", () => {
  it("fills in the cPanel names from the hosting account, or leaves examples", async () => {
    const { manualNames } = await import("../../scripts/release/installer.mjs");
    expect(manualNames("rotaract")).toEqual({
      databaseName: "rotaract_rotapress",
      migratorUser: "rotaract_rotapressmigrator",
      runtimeUser: "rotaract_rotapressapp",
    });
    for (const account of ["", "Root User", "a-very-long-account-name-x"]) expect(manualNames(account)).toEqual({});
  });
});
