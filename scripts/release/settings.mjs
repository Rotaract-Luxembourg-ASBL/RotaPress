import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

/*
 * Private settings of a prebuilt release on shared Node hosting. The data folder
 * lives outside the release (which an update replaces) and outside public_html.
 * Every file written here is mode 0600 in a mode 0700 folder.
 */

// A built release keeps these modules in app/, beside the root's RELEASE.json;
// a source checkout uses the project root.
const appRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const releaseRoot = existsSync(join(appRoot, "..", "RELEASE.json"))
  ? resolve(appRoot, "..")
  : appRoot;

/** ROTAPRESS_DATA_DIR, or ~/rotapress-data. */
export function dataDirectory(env = process.env) {
  const configured = env.ROTAPRESS_DATA_DIR;
  if (configured && !isAbsolute(configured))
    throw new Error("Set ROTAPRESS_DATA_DIR to an absolute folder path.");
  const directory = resolve(configured || join(homedir(), "rotapress-data"));
  if (directory === releaseRoot || directory.startsWith(releaseRoot + sep))
    throw new Error("Keep the RotaPress data folder outside the release folder.");
  if (/(^|[\\/])public_html([\\/]|$)/u.test(directory))
    throw new Error("Keep the RotaPress data folder outside public_html.");
  return directory;
}

export function dataFiles(directory) {
  return {
    directory,
    runtime: join(directory, "rotapress.env"),
    migrator: join(directory, "migrator.env"),
    cron: join(directory, "cron.curl"),
    cronCommand: join(directory, "cron-command.txt"),
    // When the scheduled task last ran, written by the website's /api/jobs.
    jobsStatus: join(directory, "scheduled-jobs.json"),
    installKey: join(directory, "install-key.txt"),
    installerSecret: join(directory, "installer.secret"),
    setupLink: join(directory, "setup-link.txt"),
    recoveryClaim: join(directory, "recovery-claim.txt"),
    // Database resources the installer created or was allowed to reuse.
    provisioning: join(directory, "provisioning.json"),
    // Settings entered in the installer, kept until the installation completes.
    pending: join(directory, "install-pending.json"),
    // Installation progress, shared by every application process, and its lock.
    progress: join(directory, "install-progress.json"),
    lock: join(directory, "install.lock"),
    uploads: join(directory, "uploads"),
    backups: join(directory, "backups"),
  };
}

/** Creates a private folder; refuses a symlink or a file in its place. */
export function ensurePrivateDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory())
    throw new Error("The RotaPress data folder must be a real folder.");
  chmodSync(directory, 0o700);
}

/** Atomically writes a private file (temporary file, then rename). */
export function writePrivate(path, content) {
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, content, { mode: 0o600, flag: "wx" });
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
  chmodSync(path, 0o600);
}

/** Settings text that Node's env parser reads back exactly. */
export function envText(values) {
  return (
    Object.entries(values)
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([key, value]) => {
        const text = String(value);
        if (!/^[A-Z][A-Z0-9_]*$/u.test(key) || /["\\\r\n\0]/u.test(text) || text.includes("${"))
          throw new Error(`${key} contains characters a settings file cannot store safely.`);
        return `${key}="${text}"`;
      })
      .join("\n") + "\n"
  );
}

export const readSettings = (path) => parseEnv(readFileSync(path, "utf8"));
/** A path shown before sign-in: the home folder reads as ~, not the account name. */
export const displayPath = (path) =>
  path.startsWith(homedir()) ? `~${settingsPath(path.slice(homedir().length))}` : path;
/** A path for settings files: forward slashes work on every platform and are never escapes. */
export const settingsPath = (path) => path.split(sep).join("/");
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function sameSecret(presented, expectedHash) {
  const left = Buffer.from(sha256(presented), "hex");
  const right = Buffer.from(expectedHash, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

const installKeyHours = 24;

/**
 * The one-time install key. Only someone who can read the hosting account's files
 * can continue the installer. It expires after a day and is deleted when used.
 */
export function issueInstallKey(files, now = Date.now()) {
  if (existsSync(files.installKey)) {
    const [key, expiry] = readFileSync(files.installKey, "utf8").split(/\r?\n/u);
    const expiresAt = Date.parse(expiry?.replace(/^Expires: /u, "") ?? "");
    if (/^[A-Za-z0-9_-]{43}$/u.test(key ?? "") && expiresAt > now)
      return { hash: sha256(key), expiresAt };
  }
  const key = secret();
  const expiresAt = now + installKeyHours * 60 * 60_000;
  writePrivate(files.installKey, `${key}\nExpires: ${new Date(expiresAt).toISOString()}\n`);
  return { hash: sha256(key), expiresAt };
}

/** A random per-installation key for signing installer sessions across processes. */
export function installerSecret(files) {
  if (existsSync(files.installerSecret)) {
    const value = readFileSync(files.installerSecret, "utf8").trim();
    if (/^[A-Za-z0-9_-]{43}$/u.test(value)) return value;
  }
  const value = secret();
  writePrivate(files.installerSecret, `${value}\n`);
  return value;
}

/** The cron command for the hosting panel; the key stays in the private file. */
export const cronCommand = (files) =>
  `curl --silent --show-error --fail --max-time 240 --config "${files.cron}"`;

export function cronConfig(appUrl, key) {
  return [
    "# RotaPress scheduled jobs. Private: contains the cron key.",
    `url = "${appUrl}/api/jobs"`,
    'request = "POST"',
    `header = "Authorization: Bearer ${key}"`,
    "",
  ].join("\n");
}
