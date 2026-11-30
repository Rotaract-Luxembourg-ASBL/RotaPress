import { createHmac, randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import { statfsSync, statSync, unlinkSync } from "node:fs";
import { request } from "node:https";
import { connect, isIP } from "node:net";
import { join } from "node:path";
import { assertSupportedMariaDb } from "../../db/mariadb/connection.mjs";
import { CpanelError, cpanelClient, findUapi, processesArePrivate } from "./cpanel.mjs";
import { planProvisioning } from "./provisioning.mjs";
import { displayPath, writePrivate } from "./settings.mjs";

/*
 * The installer's "Check your hosting" page, run on the server so an owner never
 * needs a terminal. Server checks are safe to show before the install key; account
 * checks (cPanel prefix, limits, quotas and existing resources) run only for an
 * installer session. Every result is Passed, Needs attention or Unavailable with a
 * plain explanation and, when needed, one action in the hosting panel. A check that
 * "blocks" stops the installation ("install") or only automatic database setup
 * ("automatic"; the owner can still create the database in cPanel). Results never
 * contain credentials, keys or file contents.
 */

export const serverChecks = [
  ["node", "Node.js version"],
  ["mariadb", "MariaDB 11.4 and InnoDB"],
  ["storage", "Private storage and disk space"],
  ["https", "HTTPS"],
  ["cpanel", "cPanel database tools"],
  ["isolation", "Process isolation"],
];
export const accountChecks = [
  ["account", "Account prefix, name limits and quotas"],
  ["conflicts", "Existing RotaPress database and accounts"],
];

/**
 * @typedef {{ status: "pass" | "attention" | "unavailable", summary: string,
 *   blocks?: "install" | "automatic", action?: string, detail?: string }} CheckResult
 */

/** @returns {CheckResult} */
const pass = (/** @type {string} */ summary) => ({ status: "pass", summary });
/** @returns {CheckResult} */
const attention = (/** @type {"install" | "automatic" | undefined} */ blocks, /** @type {string} */ summary, /** @type {string} */ action) =>
  ({ status: "attention", blocks, summary, action });
/** @returns {CheckResult} */
const unavailable = (/** @type {string} */ summary, /** @type {string | undefined} */ action = undefined) =>
  ({ status: "unavailable", summary, action });
const size = (bytes) =>
  bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.max(0, Math.floor(bytes / 2 ** 20))} MB`;
const panelRestart = "Then open Setup Node.js App, select Restart for this application and check again.";

export function nodeCheck(version = process.versions.node) {
  const [major, minor] = version.split(".").map(Number);
  if (major === 24 && minor >= 21) return pass(`Node.js ${version} runs RotaPress.`);
  return attention("install", `This application runs Node.js ${version}. RotaPress needs Node.js 24.21 or a newer 24.x release.`,
    "In cPanel, open Setup Node.js App, edit this application, choose Node.js 24 and save. Then restart it and check again.");
}

/** The server version from MariaDB's greeting, read without signing in. */
export function mariaDbGreeting(address, timeout = 5000) {
  const [host, port] = [address.slice(0, address.lastIndexOf(":")), Number(address.slice(address.lastIndexOf(":") + 1))];
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout });
    let data = Buffer.alloc(0);
    const done = (result) => { socket.destroy(); resolve(result); };
    socket.once("timeout", () => done({ error: "timed out" }));
    socket.once("error", (error) => done({ error: error.code ?? "connection failed" }));
    socket.once("close", () => done({ error: "connection closed" }));
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 4 || data.length > 4096) return data.length > 4096 ? done({ error: "unexpected answer" }) : undefined;
      const length = data.readUIntLE(0, 3);
      if (data.length < 4 + length) return;
      const payload = data.subarray(4, 4 + length);
      if (payload[0] === 0xff) return done({ error: `refused (${payload.readUInt16LE(1)})`, reachable: true });
      const end = payload.indexOf(0, 1);
      if (payload[0] !== 10 || end < 0) return done({ error: "unexpected answer" });
      // MariaDB 10.x announces itself after a "5.5.5-" compatibility prefix.
      done({ version: payload.subarray(1, end).toString("latin1").replace(/^5\.5\.5-/u, "") });
    });
  });
}

export async function mariaDbCheck(address, { detailed, cpanel, greet = mariaDbGreeting } = {}) {
  const greeting = await greet(address);
  let version = greeting.version ?? null;
  let fromPanel = false;
  if (!version && cpanel) {
    version = String((await cpanel.serverInformation())?.version ?? "") || null;
    fromPanel = Boolean(version);
  }
  const where = detailed ? `the database server at ${address}` : "the database server";
  if (!version)
    return unavailable(`RotaPress could not read the version of ${where} (${greeting.error ?? "no answer"}).`,
      "If your host gave you another database server address, open Setup Node.js App, add the environment variable " +
      `ROTAPRESS_DATABASE_ADDRESS (for example db.example.net:3306) and save. ${panelRestart}`);
  if (!/mariadb/iu.test(version)) {
    if (fromPanel) return unavailable(`cPanel reports database server version ${version.slice(0, 40)}. RotaPress confirms it is MariaDB 11.4 before creating any tables.`);
    return attention("install", `The database server runs MySQL ${version.slice(0, 40)}, not MariaDB. RotaPress needs MariaDB 11.4.`,
      "Ask your host whether MariaDB 11.4 is available for your account, or choose a plan that offers it.");
  }
  const exact = /^(\d+\.\d+\.\d+)/u.exec(version)?.[1] ?? version;
  try {
    assertSupportedMariaDb(`${exact}-MariaDB`);
  } catch {
    return attention("install", `The database server runs MariaDB ${exact}. RotaPress needs MariaDB 11.4.`,
      "Ask your host whether MariaDB 11.4 is available for your account, or choose a plan that offers it.");
  }
  return pass(`MariaDB ${exact} is available. RotaPress confirms InnoDB and the other features it needs with its own accounts before it creates any tables.`);
}

/**
 * @param {{ directory: string }} files
 * @param {{ quota?: { usedMb: number, limitMb: number | null } | null,
 *   statfs?: (path: string) => { bavail: number | bigint, bsize: number | bigint } }} [options]
 * @returns {CheckResult}
 */
export function storageCheck(files, { quota, statfs = statfsSync } = {}) {
  const folder = displayPath(files.directory);
  try {
    const probe = join(files.directory, `.write-check-${randomBytes(6).toString("hex")}`);
    writePrivate(probe, "ok\n");
    unlinkSync(probe);
  } catch {
    return attention("install", `RotaPress cannot save files in its private folder ${folder}.`,
      "In File Manager, check that this folder belongs to your account and that your disk space is not full. To use another folder, " +
      `add ROTAPRESS_DATA_DIR with an absolute path outside public_html in Setup Node.js App. ${panelRestart}`);
  }
  if (process.platform !== "win32" && (statSync(files.directory).mode & 0o077) !== 0)
    return attention("install", `Other accounts may be able to open ${folder}.`,
      "In File Manager, select the folder, choose Permissions and allow only the owner (0700). Then check again.");
  let free = null;
  try {
    const stats = statfs(files.directory);
    free = Number(stats.bavail) * Number(stats.bsize);
  } catch {
    // Reported below as unmeasured.
  }
  if (quota?.limitMb) free = Math.min(free ?? Infinity, (quota.limitMb - quota.usedMb) * 2 ** 20);
  const plan = quota?.limitMb ? ` Your plan uses ${size(quota.usedMb * 2 ** 20)} of ${size(quota.limitMb * 2 ** 20)}.` : "";
  if (free === null)
    return unavailable(`${folder} is private and writable, but RotaPress could not measure the free space.`,
      "Check your disk usage on the cPanel home page; RotaPress needs at least 100 MB, and 1 GB for uploads and backups.");
  if (free < 100 * 2 ** 20)
    return attention("install", `${folder} is writable, but only ${size(free)} is free.${plan} RotaPress needs at least 100 MB.`,
      "Delete files you no longer need in File Manager or ask your host for more space, then check again.");
  if (free < 2 ** 30)
    return attention(undefined, `${folder} is writable with ${size(free)} free.${plan} That is enough to install, but uploads and backups need about 1 GB.`,
      "Free up space or ask your host for more before you add many photos.");
  // Without cPanel's quota, statfs reports the server's disk, which a hosting plan may cap lower.
  const server = quota?.limitMb ? "" : " This is the server's free space; your hosting plan may allow less (Disk Usage on the cPanel home page).";
  return pass(`${folder} is private to your account and writable, with ${size(free)} free.${plan}${server}`);
}

const privateRanges = [
  /^0\./u, /^10\./u, /^127\./u, /^169\.254\./u, /^192\.168\./u, /^172\.(1[6-9]|2\d|3[01])\./u,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./u, /^(22[4-9]|2[3-5]\d)\./u,
];
/** Whether an address is reachable on the public internet (not loopback, private or link-local). */
export function publicAddress(address) {
  const value = address.toLowerCase().replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/u, "$1");
  if (isIP(value) === 4) return !privateRanges.some((range) => range.test(value));
  if (isIP(value) === 6) return !/^(::1?$|f[cd]|fe[89ab]|ff)/u.test(value);
  return false;
}
/** A public DNS name the browser used for the installer, without a port other than 443. */
export function publicHostName(host) {
  const name = String(host ?? "").toLowerCase().replace(/:443$/u, "");
  return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/u.test(name) &&
    !/\.(local|localhost|internal|test|invalid|example)$/u.test(name) ? name : null;
}

const certificateErrors = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME|UNABLE_TO_GET_ISSUER/u;
/** Proves that https://host serves this installer with a certificate the server trusts. */
export function httpsCheck(host, signing, { fetchText = fetchOnce } = {}) {
  const name = publicHostName(host);
  if (!name)
    return Promise.resolve(unavailable("RotaPress can check HTTPS only when you open the installer at your website's domain name.",
      "Open https://your-domain/install in your browser."));
  const nonce = randomBytes(16).toString("base64url");
  return fetchText(`https://${name}/install/https-check?n=${nonce}`).then(
    (text) => text.trim() === httpsToken(signing, nonce)
      ? pass(`https://${name} has a valid certificate and reaches this installer.`)
      : attention("install", `https://${name} answers, but not from this RotaPress installer.`,
        "In Setup Node.js App, check that this application's URL is this domain, then check again."),
    (error) => {
      const code = String(error?.code ?? "");
      if (certificateErrors.test(code))
        return attention("install", `The security certificate for ${name} is not valid yet (${code}).`,
          "In cPanel, open SSL/TLS Status, select this domain and choose Run AutoSSL. Wait a few minutes, then check again.");
      if (code === "ECONNREFUSED")
        return attention("install", `${name} does not accept HTTPS connections.`,
          "In cPanel, open SSL/TLS Status and choose Run AutoSSL for this domain, then check again.");
      return unavailable(`RotaPress could not open https://${name} from the server to confirm it (${code || "no answer"}).`,
        "If the address opens in your browser with a padlock, you can continue.");
    },
  );
}
export const httpsToken = (signing, nonce) =>
  createHmac("sha256", signing).update(`https-check:${nonce}`).digest("base64url");

function fetchOnce(url) {
  // Connects only to public addresses, so a forged Host header cannot reach internal services.
  const lookup = (hostname, options, callback) =>
    dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const allowed = addresses.filter((entry) => publicAddress(entry.address));
      if (!allowed.length) return callback(Object.assign(new Error("private address"), { code: "PRIVATE_ADDRESS" }));
      return options.all ? callback(null, allowed) : callback(null, allowed[0].address, allowed[0].family);
    });
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { method: "GET", lookup, timeout: 6000, headers: { "user-agent": "RotaPress installer" } }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
        if (body.length > 512) outgoing.destroy(Object.assign(new Error("too long"), { code: "UNEXPECTED_ANSWER" }));
      });
      response.on("end", () => (response.statusCode === 200 ? resolve(body) : reject(Object.assign(new Error("status"), { code: `HTTP_${response.statusCode}` }))));
    });
    outgoing.once("timeout", () => outgoing.destroy(Object.assign(new Error("timeout"), { code: "TIMED_OUT" })));
    outgoing.once("error", reject);
    outgoing.end();
  });
}

export function cpanelCheck(command) {
  if (command) return pass("cPanel's database tools are available to RotaPress, so it can create the database for you.");
  return unavailable("RotaPress cannot use cPanel's database tools on this server, so it cannot create the database for you.",
    "You can still install: after the install key, the installer shows how to create the database in cPanel → MySQL Databases.");
}

export function isolationCheck(isolated) {
  if (isolated) return pass("Other hosting accounts cannot see RotaPress's running programs, so the database passwords it generates stay private.");
  return attention("automatic", "Other hosting accounts on this server can see running programs. cPanel's tools receive passwords as part of the program's command, so RotaPress will not create the database for you here.",
    "Ask your host to enable CageFS or hidden processes for your account and check again, or continue and create the database yourself in cPanel → MySQL Databases.");
}

/** Prefix, name limits, quotas and existing resources, from cPanel; also returns the provisioning plan. */
export async function accountResults(cpanel, files) {
  if (!cpanel) {
    const missing = unavailable("Without cPanel's database tools, RotaPress cannot read your account's database prefix, limits and existing databases.",
      "After you continue, create the database in cPanel → MySQL Databases; the installer shows the names to use.");
    return { account: missing, conflicts: missing, plan: null, diskQuota: null };
  }
  let plan;
  try {
    plan = await planProvisioning(cpanel, files);
  } catch (error) {
    const refused = error instanceof CpanelError ? error.message : "cPanel did not answer.";
    const result = unavailable("cPanel did not let RotaPress read your account's database settings.",
      "See cPanel database tools above.");
    return { account: result, conflicts: result, plan: null, diskQuota: null, refused };
  }
  const [databaseQuota, diskQuota] = await Promise.all([cpanel.databaseQuota(), cpanel.diskQuota()]);
  const { names, limits } = plan;
  let account;
  const usage = !databaseQuota
    ? " cPanel did not report a database limit."
    : databaseQuota.max
      ? ` Databases: ${databaseQuota.count} of ${databaseQuota.max} used.`
      : ` Databases: ${databaseQuota.count} used, with no limit.`;
  if (plan.limitProblems.length)
    account = attention("automatic", plan.limitProblems.join(" "),
      "Continue and create the database yourself in cPanel → MySQL Databases, using shorter names the installer accepts.");
  else if (databaseQuota?.max && databaseQuota.count >= databaseQuota.max && plan.database.action === "create")
    account = attention("automatic", `Your plan allows ${databaseQuota.max} databases and all of them are in use.`,
      "Delete a database you no longer need in cPanel → MySQL Databases, or ask your host to raise the limit, then check again.");
  else
    account = pass(`Your account prefix is ${plan.prefix || "(none)"}. Names may be up to ${limits.maxDatabaseName} characters for databases and ${limits.maxUsername} for accounts, which fits ${names.migrator}.${usage}`);
  let conflicts;
  if (plan.conflictProblems.length)
    conflicts = attention("automatic", plan.conflictProblems.join(" "),
      "RotaPress has not changed them. Remove the conflicting item in cPanel → MySQL Databases if nothing uses it and check again, or continue and enter the database details yourself.");
  else if (plan.database.action === "resume")
    conflicts = pass(`An earlier installation attempt prepared ${names.database} and its accounts. Installing continues from there without new accounts or changed passwords.`);
  else if (plan.database.action === "reuse")
    conflicts = attention(undefined, `The database ${names.database} already exists. ${plan.database.inspected ? "It holds no tables and no other account can open it." : "No other account can open it; cPanel could not show what it holds."}`,
      "Before installing you will be asked to confirm that RotaPress may use it. RotaPress checks again that it is empty and stops without changes otherwise.");
  else
    conflicts = pass(`No database or accounts named ${names.database}, ${names.migrator} or ${names.runtime} exist yet. RotaPress creates them when you choose Create and install.`);
  return { account, conflicts, plan, diskQuota };
}

/**
 * Runs the checks of one scope ("server" before the key, "full" after it) and
 * reports each result as it completes. Returns the plan and the database setup mode.
 */
export async function runHostingChecks(scope, { files, env, address, host, signing }, record) {
  const full = scope === "full";
  const command = findUapi(env);
  const cpanel = command && full ? cpanelClient(command) : null;
  record("node", nodeCheck());
  const isolated = processesArePrivate();
  if (!full) record("cpanel", cpanelCheck(command));
  record("isolation", isolationCheck(isolated));
  const [account, mariadb, https] = await Promise.all([
    full ? accountResults(cpanel, files) : null,
    mariaDbCheck(address, { detailed: full, cpanel }),
    httpsCheck(host, signing),
  ]);
  record("mariadb", mariadb);
  record("https", https);
  record("storage", storageCheck(files, { quota: account?.diskQuota }));
  if (!account) return { plan: null, mode: null };
  // A refusal is an account setting; no answer means the tools cannot run from applications here
  // (for example cPanel's uapi inside CloudLinux CageFS, which cannot reach the cPanel program).
  const noAnswer = /^cPanel did not answer/u.test(account.refused ?? "");
  record("cpanel", !account.refused ? cpanelCheck(command) : {
    ...(noAnswer
      ? attention("automatic", "cPanel's database tools are on this server, but they cannot run from Node.js applications here, so RotaPress cannot create the database for you.",
        "Continue and create the database yourself in cPanel → MySQL Databases; the installer shows how. Your host may be able to let applications use cPanel's uapi.")
      : attention("automatic", "cPanel's database tools are on this server, but cPanel refused RotaPress's request for your database settings.",
        "Ask your host to turn on MySQL Databases for your account and check again, or continue and create the database yourself.")),
    detail: account.refused,
  });
  record("account", account.account);
  record("conflicts", account.conflicts);
  const automatic = Boolean(cpanel && isolated && account.plan) &&
    ![account.account, account.conflicts].some((result) => result.blocks === "automatic");
  return { plan: account.plan, mode: automatic ? "automatic" : "manual" };
}
