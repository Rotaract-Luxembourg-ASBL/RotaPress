import { displayPath, readSettings } from "./settings.mjs";

/*
 * Emails the club's owners after an automatic update or a failed one, with the
 * email account in use (Settings → Email), read from the database. The updater
 * sends them itself because the website may be down when an update fails.
 * Recipients are the approved owners with verified addresses, remembered in
 * update-status.json. No email settings are kept in files: when the database
 * cannot be read, no notice can be sent, and the update's status says so.
 * Messages never contain secrets.
 */

/** Why no notice went out, shown with the update's result in Settings → Updates. */
const notes = {
  unreadable: "RotaPress could not read the email account from the database, so the owner was not emailed.",
  none: "No email account is in use, so the owner was not emailed.",
};

const messages = {
  updated: ({ appUrl, from, to, backup, notesUrl }) => ({
    subject: `Your website now runs RotaPress ${to}`,
    lines: [
      `RotaPress updated ${appUrl} from version ${from} to ${to}. The website was checked after the update and works.`,
      backup ? `A backup from just before the update is saved in ${backup} on your hosting account.` : "",
      notesUrl ? `What changed: ${notesUrl}` : "",
      "You don't need to do anything. Automatic updates can be switched off in Settings, Updates.",
    ],
  }),
  "database-updated": ({ appUrl, to }) => ({
    subject: "RotaPress finished updating your website",
    lines: [`RotaPress applied the database update for version ${to} on ${appUrl}, and the website works again.`],
  }),
  "rolled-back": ({ appUrl, from, to, message }) => ({
    subject: "RotaPress could not update your website",
    lines: [
      `RotaPress tried to update ${appUrl} to ${to}, but the new version did not start. It went back to version ${from}, which works as before. Your content was not changed.`,
      `What happened: ${message}`,
      `RotaPress will not install ${to} again automatically. It tries the next release when one is published, or choose Update now in Settings, Updates.`,
    ],
  }),
  failed: ({ appUrl, from, to, message }) => ({
    subject: "RotaPress could not update your website",
    lines: [
      `RotaPress could not update ${appUrl} to ${to}. ${message}`,
      `Nothing was changed: the website still runs version ${from}. RotaPress tries again tomorrow.`,
    ],
  }),
  stopped: ({ appUrl, to, message, backup }) => ({
    subject: `Action may be needed: the update to RotaPress ${to} did not finish`,
    lines: [
      `RotaPress started updating ${appUrl} to ${to} and changed the database, but could not finish. ${message}`,
      "Visitors see a maintenance page until the update finishes. RotaPress tries again every 15 minutes and emails you when the website works.",
      `If the website is not back within an hour, ask your hosting support or the RotaPress maintainers for help${backup ? ` and mention the backup ${backup}` : ""}.`,
    ],
  }),
  unhealthy: ({ appUrl, to, backup }) => ({
    subject: `Action may be needed: your website did not start after updating to RotaPress ${to}`,
    lines: [
      `RotaPress updated ${appUrl} to ${to}, including its database, but the website did not answer afterwards. RotaPress keeps checking and emails you when it works.`,
      `If the website is not back within an hour, ask your hosting support or the RotaPress maintainers for help${backup ? ` and mention the backup ${backup}` : ""}.`,
    ],
  }),
  recovered: ({ appUrl, to }) => ({
    subject: "Your website works again",
    lines: [`${appUrl} runs RotaPress ${to} and answers normally again.`],
  }),
};

/** The email for an update outcome; exported for tests. */
export function updateEmail(kind, details) {
  const { subject, lines } = messages[kind]({ ...details, backup: details.backup ? displayPath(details.backup) : "" });
  // Subjects start with the club's sender name, like the installer's emails.
  const club = String(details.clubName ?? "").replace(/["<>\\\r\n]/gu, "").trim();
  return { subject: club ? `${club}: ${subject}` : subject, text: `${lines.filter(Boolean).join("\n\n")}\n` };
}

/**
 * Sends one update email to every owner with the club's email account in use,
 * read from the database with the website's account and the encryption key.
 * When the database cannot be read, nothing is sent and `note` says why. Never
 * throws.
 * @param {{ files: { runtime: string }, kind: string, details: Record<string, unknown>, cached?: string[],
 *   ownerEmails: (runtimeUrl: string) => Promise<string[]>,
 *   senderInUse: (runtimeUrl: string, key: string) => Promise<import("./email_accounts.mjs").Sender | null>,
 *   send?: (site: object, message: { subject: string, text: string }) => Promise<{ ok: boolean }> }} options
 * @returns {Promise<{ notified: "sent" | "failed" | "skipped", recipients: string[], note?: string }>}
 */
export async function notifyOwners({ files, kind, details, cached = [], ownerEmails, senderInUse, send }) {
  let settings;
  try {
    settings = readSettings(files.runtime);
  } catch {
    return { notified: "skipped", recipients: cached };
  }
  let recipients = cached;
  try {
    recipients = await ownerEmails(settings.DATABASE_URL);
  } catch {
    // The database may be unavailable after a failed update; use the remembered owners.
  }
  if (!recipients.length) return { notified: "skipped", recipients };
  let sender;
  try {
    sender = await senderInUse(settings.DATABASE_URL, settings.INTEGRATION_ENCRYPTION_KEY);
  } catch {
    return { notified: "failed", recipients, note: notes.unreadable };
  }
  if (!sender) return { notified: "skipped", recipients, note: notes.none };
  const sendEmail = send ?? (await import("./owner_email.mjs").catch(() => null))?.sendOwnerEmail;
  if (!sendEmail) return { notified: "failed", recipients };
  const message = updateEmail(kind, { ...details, appUrl: settings.APP_URL, clubName: sender.senderName });
  let sent = 0;
  for (const ownerEmail of recipients) {
    try {
      const result = await sendEmail({ ownerEmail, sender, appUrl: settings.APP_URL }, message);
      if (result?.ok) sent += 1;
    } catch {
      // Counted as not sent.
    }
  }
  return { notified: sent === recipients.length ? "sent" : "failed", recipients };
}
