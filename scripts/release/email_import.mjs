import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import mysql from "mysql2/promise";
import { configureMariaDbSession, mariaDbConnectionOptions } from "../../db/mariadb/connection.mjs";
import {
  emailSettingKeys, mariaDbAccess, saveInstallationSender, savedSenderMatches, savedSenderReadable, senderFromSettings,
} from "./email_accounts.mjs";
import { schemaState } from "./gate.mjs";
import { envText, readSettings, writePrivate } from "./settings.mjs";
import { writeStatus } from "./update_state.mjs";

/*
 * Installations made before the email account moved into the database keep its
 * sender, password or API key in rotapress.env. The update task imports it once
 * with the installer account: it saves the account (encrypted, labelled "Set up
 * during installation"), reads it back, and only then rewrites rotapress.env
 * without the email settings (temporary file and rename, mode 0600). A run that
 * stops halfway is repeated safely: a saved account is never added twice.
 *
 * Before owner setup, settings in the file replace the saved account (nobody can
 * change it in the browser yet). Afterwards the database is the source of truth;
 * when nobody can sign in because the account in use stopped working, the owner
 * adds the new details and EMAIL_REPLACE="yes" to rotapress.env in File Manager:
 * the next run replaces the account from installation, makes it the one in use,
 * reads it back and removes both from the file.
 *
 * Going back to an older release after this import means restoring the backup
 * taken before the update: older releases refuse the newer database anyway, and
 * that backup's settings still hold the email values they read.
 */

const emailKeys = new Set(emailSettingKeys);

/** Whether a settings file still holds email settings for the import. */
export const hasEmailSettings = (settings) => emailSettingKeys.some((key) => settings[key] !== undefined);

/** Refuses, before anything changes, settings whose sender could not be imported. */
export function checkEmailSettings(files) {
  const settings = parseEnv(readFileSync(files.runtime, "utf8"));
  if (!hasEmailSettings(settings)) return;
  const { problems } = senderFromSettings(settings);
  if (problems.length)
    throw new Error(`The email settings in rotapress.env cannot be moved into the database: ${problems[0]} Correct them in File Manager, then try again.`);
}

/**
 * The settings text without the email lines. Other lines are kept as written;
 * when the result does not read back exactly, the file is written anew.
 */
export function withoutEmailSettings(text) {
  const expected = Object.fromEntries(Object.entries(parseEnv(text)).filter(([key]) => !emailKeys.has(key)));
  const kept = text.split(/\r?\n/u).filter((line) => {
    const key = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/u.exec(line)?.[1];
    return !key || !emailKeys.has(key);
  }).join("\n").replace(/\n*$/u, "\n");
  return JSON.stringify(parseEnv(kept)) === JSON.stringify(expected) ? kept : envText(expected);
}

/**
 * Imports the sender from rotapress.env, then removes the email settings from it.
 * `keepSettings` (a new release's activation, run by the previous release's update
 * task) saves the account but leaves the file, and any EMAIL_REPLACE, to the new
 * release's next run.
 * @param {{ files: { runtime: string }, migratorUrl: string, keepSettings?: boolean,
 *   connect?: (url: string) => Promise<import("mysql2/promise").Connection> }} options
 * @returns {Promise<{ outcome: "none" | "imported" | "kept" | "replaced" | "removed" }>}
 *   "kept": an account from installation was already saved and still works with this key
 */
export async function importEmailSettings({ files, migratorUrl, keepSettings = false, connect }) {
  const text = readFileSync(files.runtime, "utf8");
  const settings = parseEnv(text);
  if (!hasEmailSettings(settings)) return { outcome: "none" };
  const { sender, problems } = senderFromSettings(settings);
  if (problems.length) checkEmailSettings(files);
  const replace = !keepSettings && settings.EMAIL_REPLACE === "yes";
  let outcome = "removed";
  if (sender) {
    const connection = await (connect ?? (async (url) => {
      const opened = await mysql.createConnection(mariaDbConnectionOptions(url));
      await configureMariaDbSession(opened);
      return opened;
    }))(migratorUrl);
    try {
      const db = mariaDbAccess(connection);
      const key = settings.INTEGRATION_ENCRYPTION_KEY;
      const saved = await saveInstallationSender(db, key, sender, { replacePending: true, replace });
      if (saved.action === "kept" && !(await savedSenderReadable(db, key, saved.id)))
        throw new Error("The email account saved in the database cannot be read with this installation's key, so rotapress.env was not changed. To replace it with the settings in rotapress.env, add EMAIL_REPLACE=\"yes\" there.");
      if (saved.action !== "kept" && !(await savedSenderMatches(db, key, saved.id, sender)))
        throw new Error("The email account could not be read back from the database, so rotapress.env was not changed.");
      outcome = saved.action === "created" ? "imported" : saved.action;
    } finally {
      await connection.end().catch(() => undefined);
    }
  }
  if (!keepSettings) writePrivate(files.runtime, withoutEmailSettings(text));
  return { outcome };
}

/** What Settings → Updates says about the last move, without any value from the file. */
const outcomeMessages = {
  imported: "The email account from rotapress.env is now saved in the database, encrypted, and the file no longer holds it.",
  kept: "rotapress.env held email settings again. The account already saved in the database was kept and the settings were removed from the file. To replace that account from the file, add EMAIL_REPLACE=\"yes\" with the new settings.",
  replaced: "The email account set up during installation was replaced with the settings from rotapress.env and is now the one in use. They were removed from the file.",
  removed: "Email switches without an account were removed from rotapress.env.",
};

/**
 * The update task's step, run while it holds the update lock: email settings
 * still in rotapress.env (an update's activation, a restored older backup, an
 * owner's EMAIL_REPLACE) move into the database once the database is current.
 * Never throws; the outcome is kept in update-status.json and shown in Settings.
 */
export async function moveEmailSettings(files, { importSettings = importEmailSettings, state = schemaState, now = () => new Date() } = {}) {
  if (!existsSync(files.runtime) || !existsSync(files.migrator) || !hasEmailSettings(readSettings(files.runtime))) return null;
  if ((await state(readSettings(files.runtime).DATABASE_URL)) !== "current") return null;
  let result;
  try {
    const { outcome } = await importSettings({ files, migratorUrl: readSettings(files.migrator).MIGRATION_DATABASE_URL });
    result = { outcome, message: outcomeMessages[outcome] ?? "" };
  } catch (error) {
    const own = error instanceof Error && !("code" in error) && !("errno" in error);
    result = { outcome: "failed",
      message: own ? error.message : `The email settings in rotapress.env could not be moved into the database (${String(error?.code ?? "UNKNOWN")}). RotaPress tries again in five minutes.` };
  }
  writeStatus(files, { emailSettings: { at: now().toISOString(), ...result } });
  return result;
}
