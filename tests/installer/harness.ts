import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import mysql, { type Connection } from "mysql2/promise";
import { crontabStandIn } from "../release/crontab-stand-in.mjs";

/*
 * Starts the release installer from the source checkout on loopback, with the
 * local uapi stand-in (tests/release/fake-uapi.mjs) against the local MariaDB
 * container, and a stand-in crontab (tests/release/fake-crontab.mjs) that starts
 * with another tool's lines. Synthetic data only; every database and account
 * carries a unique test prefix and is dropped afterwards.
 */

const root = resolve(".");
const secrets = parseEnv(readFileSync(join(root, ".local", "mariadb.env"), "utf8"));
const rootUrl = `mysql://root:${encodeURIComponent(secrets.MARIADB_ROOT_PASSWORD ?? "")}@127.0.0.1:53306`;

export type Installer = {
  origin: string;
  prefix: string;
  names: { database: string; migrator: string; runtime: string };
  data: string;
  deny: (functions: string) => void;
  crontab: ReturnType<typeof crontabStandIn>;
  calls: () => string[];
  key: () => string;
  restart: (extra?: Record<string, string>) => Promise<void>;
  stop: () => Promise<void>;
  exited: () => Promise<number | null>;
  admin: Connection;
  dispose: () => Promise<void>;
};

/** Lines another tool already keeps in the hosting account's crontab. */
export const existingCrontab = 'MAILTO="club@rotapress-example.org"\n15 3 * * * /usr/local/bin/other-task\n';

let nextPort = 56220;

export async function startInstaller(extra: Record<string, string> = {}): Promise<Installer> {
  const prefix = `rpb${randomBytes(2).toString("hex")}_`;
  const names = { database: `${prefix}rotapress`, migrator: `${prefix}rotapressmigrator`, runtime: `${prefix}rotapressapp` };
  // Outside the checkout: the installer refuses a data folder inside the release.
  const work = join(tmpdir(), `rotapress-installer-${randomBytes(4).toString("hex")}`);
  const data = join(work, "data");
  mkdirSync(work, { recursive: true });
  const port = nextPort++;
  const origin = `http://127.0.0.1:${port}`;
  const denyFile = join(work, "uapi-deny.txt");
  const log = join(work, "uapi.log");
  writeFileSync(denyFile, "");
  // Never the real crontab: the installer offers to add its tasks to this stand-in.
  const crontab = crontabStandIn(join(work, "crontab"), { content: existingCrontab });
  const admin = await mysql.createConnection({ host: "127.0.0.1", port: 53306, user: "root", password: secrets.MARIADB_ROOT_PASSWORD });
  const drop = async () => {
    await admin.query(`DROP DATABASE IF EXISTS \`${names.database}\``);
    for (const user of [names.migrator, names.runtime]) await admin.query("DROP USER IF EXISTS ?@'%'", [user]);
  };
  await drop();
  let child: ChildProcess | null = null;
  let exit: Promise<number | null> = Promise.resolve(null);
  const launch = async (more: Record<string, string>) => {
    const running = spawn(process.execPath, [join(root, "tests", "installer", "start-installer.mjs")], {
      cwd: root,
      env: {
        NODE_ENV: "production",
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: work,
        USERPROFILE: work,
        ROTAPRESS_DATA_DIR: data,
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        ROTAPRESS_UAPI: join(root, "tests", "release", "fake-uapi.mjs"),
        ROTAPRESS_DATABASE_ADDRESS: "127.0.0.1:53306",
        FAKE_UAPI_ROOT_URL: rootUrl,
        FAKE_UAPI_PREFIX: prefix,
        FAKE_UAPI_DENY_FILE: denyFile,
        FAKE_UAPI_LOG: log,
        ROTAPRESS_CRONTAB: crontab.command,
        ...extra,
        ...more,
      },
      stdio: "ignore",
      windowsHide: true,
    });
    child = running;
    exit = new Promise((done) => running.once("exit", (code) => done(code)));
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try {
        if ((await fetch(`${origin}/api/health`)).status === 503) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((done) => setTimeout(done, 250));
    }
    throw new Error("The installer did not start.");
  };
  await launch({});
  const stop = async () => {
    if (child && child.exitCode === null) {
      child.kill();
      await exit;
    }
  };
  return {
    origin,
    prefix,
    names,
    data,
    admin,
    deny: (functions) => writeFileSync(denyFile, functions),
    crontab,
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line).func) : []),
    key: () => readFileSync(join(data, "install-key.txt"), "utf8").split(/\r?\n/u)[0] ?? "",
    restart: async (more = {}) => {
      await stop();
      await launch(more);
    },
    stop,
    exited: () => exit,
    dispose: async () => {
      await stop();
      await drop().catch(() => undefined);
      await admin.end();
      rmSync(work, { recursive: true, force: true });
    },
  };
}

/** Creates the database and both accounts as an owner would in cPanel → MySQL Databases. */
export async function createDatabaseByHand(installer: Installer) {
  const { admin, names } = installer;
  const migratorPassword = randomBytes(18).toString("hex");
  const runtimePassword = randomBytes(18).toString("hex");
  const escaped = names.database.replaceAll("_", "\\_");
  await admin.query(`CREATE DATABASE \`${names.database}\``);
  await admin.query("CREATE USER ?@'%' IDENTIFIED BY ?", [names.migrator, migratorPassword]);
  await admin.query("CREATE USER ?@'%' IDENTIFIED BY ?", [names.runtime, runtimePassword]);
  await admin.query(`GRANT ALL PRIVILEGES ON \`${escaped}\`.* TO ?@'%'`, [names.migrator]);
  await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${escaped}\`.* TO ?@'%'`, [names.runtime]);
  return { migratorPassword, runtimePassword };
}
