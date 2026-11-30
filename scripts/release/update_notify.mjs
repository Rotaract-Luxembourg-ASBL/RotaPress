import { displayPath, readSettings } from "./settings.mjs";

/*
 * Emails the club's owners after an automatic update or a failed one, through the
 * email service chosen in the installer (rotapress.env). The updater sends them
 * itself because the website may be down when an update fails. Recipients are
 * the approved owners with verified addresses, remembered in update-status.json
 * for when the database cannot be read. Messages never contain secrets.
 */

const emailKeys = new Set(["EMAIL_PROVIDER", "EMAIL_FROM_NAME", "EMAIL_FROM_ADDRESS", "EMAIL_REPLY_TO", "RESEND_API_KEY",
  "SMTP_HOST", "SMTP_PORT", "SMTP_USERNAME", "SMTP_PASSWORD"]);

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
 * Sends one update email to every owner. Never throws.
 * @returns {Promise<{ notified: "sent" | "failed" | "skipped", recipients: string[] }>}
 */
export async function notifyOwners({ files, kind, details, cached = [], ownerEmails, send }) {
  let settings;
  try {
    settings = readSettings(files.runtime);
  } catch {
    return { notified: "skipped", recipients: cached };
  }
  if (!["smtp", "resend"].includes(settings.EMAIL_PROVIDER)) return { notified: "skipped", recipients: cached };
  let recipients = cached;
  try {
    recipients = await ownerEmails(settings.DATABASE_URL);
  } catch {
    // The database may be unavailable after a failed update; use the remembered owners.
  }
  if (!recipients.length) return { notified: "skipped", recipients };
  const sendEmail = send ?? (await import("./owner_email.mjs").catch(() => null))?.sendOwnerEmail;
  if (!sendEmail) return { notified: "failed", recipients };
  const message = updateEmail(kind, { ...details, appUrl: settings.APP_URL, clubName: settings.EMAIL_FROM_NAME });
  // Only the email service's own settings leave this module.
  const emailSettings = Object.fromEntries(Object.entries(settings).filter(([key]) => emailKeys.has(key)));
  let sent = 0;
  for (const ownerEmail of recipients) {
    try {
      const result = await sendEmail({ ownerEmail, emailSettings, appUrl: settings.APP_URL }, message);
      if (result?.ok) sent += 1;
    } catch {
      // Counted as not sent.
    }
  }
  return { notified: sent === recipients.length ? "sent" : "failed", recipients };
}
