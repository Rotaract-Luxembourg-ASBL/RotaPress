import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";

/*
 * cPanel UAPI through the local account identity: the `uapi` command runs as the
 * hosting account that runs RotaPress, so the installer needs no cPanel password or
 * API token. It is used only while the installer runs, never by the website.
 *
 * `uapi` takes parameters as command arguments, so a generated password is briefly
 * visible to processes that can read this account's command lines. Automatic setup
 * therefore requires that other hosting accounts cannot see this account's
 * processes (CloudLinux CageFS or a hidepid /proc), which `processesArePrivate`
 * checks on the host.
 */

const installedPaths = ["/usr/local/cpanel/bin/uapi", "/usr/bin/uapi"];

/** The `uapi` command of this server, or null when it is not available. */
export function findUapi(env = process.env) {
  // ROTAPRESS_UAPI selects another command, for rehearsals with a stand-in.
  if (env.ROTAPRESS_UAPI) return existsSync(env.ROTAPRESS_UAPI) ? env.ROTAPRESS_UAPI : null;
  return installedPaths.find((path) => existsSync(path)) ?? null;
}

/**
 * Whether processes of other hosting accounts are hidden from this one. The
 * options exist for tests; the installer always reads the host's own /proc.
 */
export function processesArePrivate({
  platform = process.platform,
  uid = typeof process.getuid === "function" ? process.getuid() : null,
  proc = "/proc",
  loginDefs = "/etc/login.defs",
} = {}) {
  // cPanel runs only on Linux; elsewhere no other hosting account shares /proc.
  if (platform !== "linux" || uid === null) return true;
  let minimum = 1000;
  try {
    minimum = Number(/^UID_MIN\s+(\d+)/mu.exec(readFileSync(loginDefs, "utf8"))?.[1] ?? 1000);
  } catch {
    // The default for current Linux distributions.
  }
  for (const entry of readdirSync(proc)) {
    if (!/^\d+$/u.test(entry)) continue;
    let owner;
    try {
      owner = statSync(`${proc}/${entry}`).uid;
    } catch {
      continue;
    }
    // Hosting accounts have ordinary user IDs; root, services and nobody do not.
    if (owner !== uid && owner >= minimum && owner < 60000) return false;
  }
  return true;
}

/** A cPanel refusal with its own message, redacted of any secret that was sent. */
export class CpanelError extends Error {}

function run(command, module, func, args, secrets) {
  const argv = [
    "--output=json",
    module,
    func,
    ...Object.entries(args).map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`),
  ];
  // A JavaScript stand-in runs through Node; the real uapi is an executable.
  const [file, parameters] = /\.m?js$/u.test(command) ? [process.execPath, [command, ...argv]] : [command, argv];
  const redact = (text) => secrets.reduce((clean, value) => clean.split(value).join("[hidden]"), String(text));
  return new Promise((resolve, reject) => {
    execFile(file, parameters, { timeout: 60_000, maxBuffer: 4 << 20, windowsHide: true }, (error, stdout, stderr) => {
      const text = String(stdout);
      let result;
      try {
        // The answer is one JSON document; a host may print a notice before it.
        result = JSON.parse(text.slice(text.indexOf("{")))?.result ?? null;
      } catch {
        result = null;
      }
      if (!result) {
        // The command's own reason, redacted and shortened, so the owner (and their host) can act on it.
        const reason = redact(String(stderr ?? "")).replace(/[^\x20-\x7e]+/gu, " ").trim().slice(0, 240);
        const code = error ? redact(error.code ?? "error") : "";
        const detail = [code, reason].filter(Boolean).join(": ");
        return reject(new CpanelError(`cPanel did not answer ${module}::${func}${detail ? ` (${detail})` : ""}.`));
      }
      if (Number(result.status) !== 1) {
        const reason = [...(result.errors ?? []), ...(result.messages ?? [])].join(" ").trim() || "the request was refused";
        return reject(new CpanelError(redact(`cPanel refused ${module}::${func}: ${reason}`).slice(0, 400)));
      }
      resolve(result.data);
    });
  });
}

/** The tables, views, routines, triggers and events in a schema dump, not the database itself. */
export const schemaObjects = (dump) => (dump.match(/\bCREATE\b(?!\s+(?:DATABASE|SCHEMA)\b)/giu) ?? []).length;

/** The MySQL functions of cPanel UAPI that the installer uses. */
export function cpanelClient(command) {
  const call = (module, func, args = {}, secrets = []) => run(command, module, func, args, secrets);
  return {
    async restrictions() {
      const data = await call("Mysql", "get_restrictions");
      return {
        prefix: String(data?.prefix ?? ""),
        maxDatabaseName: Number(data?.max_database_name_length ?? 64),
        maxUsername: Number(data?.max_username_length ?? 47),
      };
    },
    async databases() {
      return ((await call("Mysql", "list_databases")) ?? []).map((item) => ({
        name: String(item.database),
        users: (item.users ?? []).map(String),
      }));
    },
    /** How many objects a database holds, read without access to it, or null when cPanel cannot tell. */
    async objectsIn(database) {
      try {
        const dump = await call("Mysql", "dump_database_schema", { dbname: database });
        return typeof dump === "string" ? schemaObjects(dump) : null;
      } catch {
        return null; // Not every cPanel version offers it; the installer checks again with access.
      }
    },
    async users() {
      return ((await call("Mysql", "list_users")) ?? []).map((item) => ({
        name: String(item.user),
        databases: (item.databases ?? []).map(String),
      }));
    },
    async serverInformation() {
      try {
        return await call("Mysql", "get_server_information");
      } catch {
        return null; // Older cPanel versions lack this function.
      }
    },
    /** The account's disk quota in megabytes (limit null when unlimited), or null when cPanel cannot tell. */
    async diskQuota() {
      try {
        const data = await call("Quota", "get_quota_info");
        const used = Number(data?.megabytes_used);
        const limit = Number(data?.megabyte_limit);
        if (!Number.isFinite(used) || !Number.isFinite(limit)) return null;
        return { usedMb: used, limitMb: limit > 0 ? limit : null };
      } catch {
        return null;
      }
    },
    /** How many databases the account has and may have (max null when unlimited), or null. */
    async databaseQuota() {
      try {
        const data = await call("StatsBar", "get_stats", { display: "sqldatabases" });
        const item = (Array.isArray(data) ? data : []).find((entry) => /sqldatabases/u.test(String(entry?.name ?? entry?.id ?? "")));
        const count = Number(item?._count ?? item?.count);
        if (!item || !Number.isFinite(count)) return null;
        const raw = item._max ?? item.max;
        const max = /^\d+$/u.test(String(raw)) ? Number(raw) : null; // "unlimited" or absent
        return { count, max: max && max > 0 ? max : null };
      } catch {
        return null;
      }
    },
    createDatabase: (name) => call("Mysql", "create_database", { name }),
    createUser: (name, password) => call("Mysql", "create_user", { name, password }, [password]),
    grant: (user, database, privileges) =>
      call("Mysql", "set_privileges_on_database", { user, database, privileges }),
    revoke: (user, database) => call("Mysql", "revoke_access_to_database", { user, database }),
  };
}
