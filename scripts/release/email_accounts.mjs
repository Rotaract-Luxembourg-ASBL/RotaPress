import { randomUUID } from "node:crypto";
import { openEmailSecret, sealEmailSecret } from "./credential_envelope.mjs";

/*
 * The club's email accounts as the scripts see them: the installer saves the
 * sender it collects, the update task imports the one an older installer wrote
 * into rotapress.env, Docker hosting imports its settings on start, and update
 * notices read the account in use. Rows are the website's `email_connection`
 * rows; passwords and keys are sealed with the installation's encryption key
 * (credential_envelope.mjs), exactly as Settings → Email saves them. The website
 * never reads email settings from files.
 *
 * A database is passed as { engine, query(sql, params) → rows, transaction(work) }
 * (see mariaDbAccess and postgresAccess); SQL uses "?" placeholders.
 */

/** Settings-file keys that held the sender before it moved into the database. */
export const emailSettingKeys = ["EMAIL_PROVIDER", "EMAIL_FROM_NAME", "EMAIL_FROM_ADDRESS", "EMAIL_REPLY_TO",
  "RESEND_API_KEY", "SMTP_HOST", "SMTP_PORT", "SMTP_USERNAME", "SMTP_PASSWORD", "SMTP_SECURITY", "EMAIL_REPLACE"];

const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
export const singleLine = (value, max) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max &&
  [...value].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127);
export const publicHost = (host) =>
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u.test(host) && host.includes(".") &&
  !/^\d+(\.\d+){3}$/u.test(host) &&
  !/(^|\.)(local|localhost|internal|test|invalid|example)$/u.test(host);
export const validSenderEmail = (value) => email.test(value) && value.length <= 254;

/**
 * @typedef {{ provider: "smtp" | "resend", senderName: string, senderEmail: string, replyTo: string,
 *   smtp: { host: string, port: 465 | 587, username: string } | null, secret: string }} Sender
 */

/**
 * Plain reasons a sender cannot be saved; empty when it can. The website's own
 * form (email_schemas.ts) applies the same limits.
 * @param {Sender} sender
 */
export function senderProblems(sender) {
  const problems = [];
  if (!singleLine(sender.senderName, 100)) problems.push("Enter the sender name (up to 100 characters).");
  // The website's limit for a saved password or key (email_schemas.ts): 200 characters and 256 bytes.
  if (typeof sender.secret === "string" && Buffer.byteLength(sender.secret, "utf8") > 256)
    problems.push("Use a password or API key of at most 256 bytes.");
  if (!validSenderEmail(sender.senderEmail)) problems.push("Enter the verified sender email address of your email service.");
  if (sender.replyTo && !validSenderEmail(sender.replyTo)) problems.push("Enter a valid reply-to address.");
  if (sender.provider === "smtp") {
    const smtp = sender.smtp;
    if (!smtp || !publicHost(smtp.host) || ![465, 587].includes(smtp.port) || !singleLine(smtp.username, 200) ||
        !singleLine(sender.secret, 200))
      problems.push("Enter your SMTP provider's public host name, port 465 or 587, username and password.");
  } else if (sender.provider === "resend") {
    if (!/^re_[a-zA-Z0-9_-]{12,197}$/u.test(sender.secret ?? "")) problems.push("Enter a Resend API key.");
  } else problems.push("Choose SMTP or Resend for email.");
  return problems;
}

/**
 * The sender an older installer (or Docker hosting) wrote into settings.
 * @param {Record<string, string | undefined>} settings
 * @returns {{ sender: Sender | null, problems: string[] }} no sender for "disabled" or "development"
 */
export function senderFromSettings(settings) {
  const provider = settings.EMAIL_PROVIDER;
  if (provider !== "smtp" && provider !== "resend") return { sender: null, problems: [] };
  const sender = {
    provider,
    senderName: settings.EMAIL_FROM_NAME || "RotaPress",
    senderEmail: String(settings.EMAIL_FROM_ADDRESS ?? "").toLowerCase(),
    replyTo: String(settings.EMAIL_REPLY_TO ?? "").toLowerCase(),
    smtp: provider === "smtp"
      ? { host: String(settings.SMTP_HOST ?? "").toLowerCase(), port: Number(settings.SMTP_PORT), username: String(settings.SMTP_USERNAME ?? "") }
      : null,
    secret: String((provider === "resend" ? settings.RESEND_API_KEY : settings.SMTP_PASSWORD) ?? ""),
  };
  return { sender, problems: senderProblems(sender) };
}

/** A mysql2 connection (MariaDB release scripts). */
export const mariaDbAccess = (connection) => ({
  engine: "mariadb",
  table: "`email_connection`",
  installation: "`installation`",
  query: async (sql, params = []) => (await connection.query(sql, params))[0],
  transaction: async (work) => {
    await connection.beginTransaction();
    try {
      const result = await work();
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    }
  },
});

/** A pg client (Docker hosting and tests). */
export const postgresAccess = (client) => ({
  engine: "postgresql",
  table: "club.email_connection",
  installation: "club.installation",
  query: async (sql, params = []) => {
    let index = 0;
    return (await client.query(sql.replace(/\?/gu, () => `$${(index += 1)}`), params)).rows;
  },
  transaction: async (work) => {
    await client.query("BEGIN");
    try {
      const result = await work();
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  },
});

const columns = "id, organization_id, source, name, provider, sender_name, sender_email, reply_to, smtp, secret, is_default";
const truthy = (value) => value === true || value === 1 || value === "1";
const parseSmtp = (value) => (typeof value === "string" ? JSON.parse(value) : value ?? null);

/** @returns {Sender & { id: string, organizationId: string | null, source: string, isDefault: boolean }} */
function rowSender(key, row) {
  const organizationId = row.organization_id ?? null;
  return {
    id: String(row.id),
    organizationId,
    source: String(row.source),
    isDefault: truthy(row.is_default),
    provider: row.provider,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    replyTo: row.reply_to ?? "",
    smtp: parseSmtp(row.smtp),
    secret: openEmailSecret(key, row.secret, organizationId, String(row.id)),
  };
}

/**
 * Saves the installation's sender as an email account. Before owner setup it has
 * no organization and is the one in use; `replacePending` (an installer retry,
 * which seals with a new key, or an import before setup) replaces such a row.
 * Once the club exists it joins the club's accounts, in use only when no other
 * account is, and an account from installation that is already saved is kept:
 * the import runs once. `replace` (the owner's explicit EMAIL_REPLACE="yes" in
 * rotapress.env, for when nobody can sign in) overwrites the account from
 * installation with these details and makes it the account in use.
 * @param {ReturnType<typeof mariaDbAccess>} db
 * @param {string} key the installation's INTEGRATION_ENCRYPTION_KEY
 * @param {Sender} sender
 * @returns {Promise<{ id: string, action: "created" | "kept" | "replaced", inUse: boolean }>}
 */
export async function saveInstallationSender(db, key, sender, { replacePending = false, replace = false } = {}) {
  if (senderProblems(sender).length) throw new Error("The email account is incomplete.");
  return db.transaction(async () => {
    const [installation] = await db.query(`SELECT organization_id FROM ${db.installation} WHERE id = 1 FOR UPDATE`);
    if (!installation) throw new Error("Install RotaPress before saving its email account.");
    const organizationId = installation.organization_id ?? null;
    const scope = organizationId ? "organization_id = ?" : "organization_id IS NULL";
    const scopeParams = organizationId ? [organizationId] : [];
    const existing = await db.query(`SELECT id, is_default FROM ${db.table} WHERE ${scope} AND source = 'installation'`, scopeParams);
    const smtp = sender.smtp ? JSON.stringify(sender.smtp) : null;
    if (organizationId && existing.length && replace) {
      const id = String(existing[0].id);
      await db.query(`UPDATE ${db.table} SET is_default = FALSE, version = version + 1 WHERE organization_id = ? AND is_default AND id <> ?`,
        [organizationId, id]);
      await db.query(
        `UPDATE ${db.table} SET provider = ?, sender_name = ?, sender_email = ?, reply_to = ?, smtp = ?, secret = ?, is_default = TRUE,
           verified_at = NULL, version = version + 1 WHERE id = ?`,
        [sender.provider, sender.senderName, sender.senderEmail, sender.replyTo ?? "", smtp,
          sealEmailSecret(key, sender.secret, organizationId, id), id]);
      return { id, action: "replaced", inUse: true };
    }
    const keep = () => ({ id: String(existing[0].id), action: "kept", inUse: truthy(existing[0].is_default) });
    if (existing.length && !(organizationId === null && (replacePending || replace))) return keep();
    // Before setup, the same details read again (the next run after an import) change nothing.
    if (existing.length === 1 && !replace && (await savedSenderMatches(db, key, String(existing[0].id), sender))) return keep();
    if (existing.length) await db.query(`DELETE FROM ${db.table} WHERE organization_id IS NULL`);
    if (organizationId && replace)
      await db.query(`UPDATE ${db.table} SET is_default = FALSE, version = version + 1 WHERE organization_id = ? AND is_default`, [organizationId]);
    const inUse = organizationId
      ? !(await db.query(`SELECT id FROM ${db.table} WHERE organization_id = ? AND is_default`, [organizationId])).length
      : true;
    const id = randomUUID();
    await db.query(
      `INSERT INTO ${db.table} (id, organization_id, source, name, provider, sender_name, sender_email, reply_to, smtp, secret, is_default, version)
       VALUES (?, ?, 'installation', ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [id, organizationId, "Club email", sender.provider, sender.senderName, sender.senderEmail, sender.replyTo ?? "",
        smtp, sealEmailSecret(key, sender.secret, organizationId, id), inUse],
    );
    return { id, action: existing.length || replace ? "replaced" : "created", inUse };
  });
}

/** Whether a saved account's password or key opens with this installation's key. */
export async function savedSenderReadable(db, key, id) {
  const [row] = await db.query(`SELECT ${columns} FROM ${db.table} WHERE id = ?`, [id]);
  try {
    return Boolean(row && rowSender(key, row));
  } catch {
    return false;
  }
}

/**
 * Reads one saved account back and compares it with what was meant to be saved,
 * including the decrypted password or key. False when this key cannot open it.
 */
export async function savedSenderMatches(db, key, id, sender) {
  const [row] = await db.query(`SELECT ${columns} FROM ${db.table} WHERE id = ?`, [id]);
  if (!row) return false;
  let saved;
  try {
    saved = rowSender(key, row);
  } catch {
    return false;
  }
  return saved.provider === sender.provider && saved.senderEmail === sender.senderEmail &&
    saved.secret === sender.secret && JSON.stringify(saved.smtp) === JSON.stringify(sender.smtp ?? null);
}

/**
 * The account the website sends with: the club's account in use, or before owner
 * setup the one from installation. Null when none is saved.
 * @returns {Promise<(Sender & { id: string }) | null>}
 */
export async function senderInUse(db, key) {
  const [installation] = await db.query(`SELECT organization_id FROM ${db.installation} WHERE id = 1`);
  const organizationId = installation?.organization_id ?? null;
  const rows = organizationId
    ? await db.query(`SELECT ${columns} FROM ${db.table} WHERE organization_id = ? AND is_default`, [organizationId])
    : [];
  const [row] = rows.length ? rows
    : await db.query(`SELECT ${columns} FROM ${db.table} WHERE organization_id IS NULL AND is_default`);
  return row ? rowSender(key, row) : null;
}
