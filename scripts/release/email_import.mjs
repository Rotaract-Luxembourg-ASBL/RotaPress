import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import mysql from "mysql2/promise";
import { configureMariaDbSession, mariaDbConnectionOptions } from "../../db/mariadb/connection.mjs";
import { emailSettingKeys, mariaDbAccess, saveInstallationSender, savedSenderMatches, senderFromSettings } from "./email_accounts.mjs";
import { envText, writePrivate } from "./settings.mjs";

/*
 * Installations made before the email account moved into the database keep its
 * sender, password or API key in rotapress.env. The update task imports it once
 * with the installer account: it saves the account (encrypted, labelled "Set up
 * during installation"), reads it back, and only then rewrites rotapress.env
 * without the email settings (temporary file and rename, mode 0600). A run that
 * stops halfway is repeated safely: a saved account is never added twice.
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
 * task) saves the account but leaves the file to the new release's next run.
 * @param {{ files: { runtime: string }, migratorUrl: string, keepSettings?: boolean,
 *   connect?: (url: string) => Promise<import("mysql2/promise").Connection> }} options
 * @returns {Promise<{ outcome: "none" | "imported" | "kept" | "removed" }>} "kept": an account from installation was already saved
 */
export async function importEmailSettings({ files, migratorUrl, keepSettings = false, connect }) {
  const text = readFileSync(files.runtime, "utf8");
  const settings = parseEnv(text);
  if (!hasEmailSettings(settings)) return { outcome: "none" };
  const { sender, problems } = senderFromSettings(settings);
  if (problems.length) checkEmailSettings(files);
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
      const saved = await saveInstallationSender(db, key, sender);
      if (saved.created && !(await savedSenderMatches(db, key, saved.id, sender)))
        throw new Error("The email account could not be read back from the database, so rotapress.env was not changed.");
      outcome = saved.created ? "imported" : "kept";
    } finally {
      await connection.end().catch(() => undefined);
    }
  }
  if (!keepSettings) writePrivate(files.runtime, withoutEmailSettings(text));
  return { outcome };
}
