import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import type { Connection } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openEmailSecret, sealEmailSecret } from "../../scripts/release/credential_envelope.mjs";
import { emailSettingKeys } from "../../scripts/release/email_accounts.mjs";
import { checkEmailSettings, importEmailSettings, moveEmailSettings, withoutEmailSettings } from "../../scripts/release/email_import.mjs";
import { notifyOwners } from "../../scripts/release/update_notify.mjs";
import { emailSenderInUse } from "../../scripts/release/update_steps.mjs";
import { dataFiles, envText } from "../../scripts/release/settings.mjs";
import { mariaDbTargets, openSession, resetFoundation, rows } from "./harness";

/*
 * M08 on real MariaDB 11.4: an installation made before email accounts moved into
 * the database keeps its sender in rotapress.env. The update task imports it once
 * with the installer account, reads it back, and only then rewrites the settings
 * file without the email lines. Update notices then send with the account in use
 * read from the database, and say so when the database cannot be read.
 */

const key = randomBytes(32).toString("hex");
const password = `synthetic-${randomBytes(8).toString("hex")}`;
const legacy = {
  ROTAPRESS_DEPLOYMENT: "hosted",
  APP_URL: "https://club.example.org",
  INTEGRATION_ENCRYPTION_KEY: key,
  EMAIL_REMOTE_DELIVERY_ENABLED: "true",
  EMAIL_PROVIDER: "smtp",
  EMAIL_FROM_NAME: "Synthetic Club",
  EMAIL_FROM_ADDRESS: "club@club.example.org",
  SMTP_HOST: "smtp.club.example.org",
  SMTP_PORT: "587",
  SMTP_USERNAME: "club",
  SMTP_PASSWORD: password,
};
type Account = { id: string; organizationId: string | null; source: string; isDefault: number; secret: string };
let migrator: Connection;
let targets: Awaited<ReturnType<typeof mariaDbTargets>>;
let work: string;
let files: ReturnType<typeof dataFiles>;

const accounts = () =>
  rows<Account>(migrator, "SELECT id, organization_id AS organizationId, source, is_default AS isDefault, secret FROM email_connection ORDER BY source");
const settings = () => parseEnv(readFileSync(files.runtime, "utf8"));
const runtime = (values: Record<string, string>) =>
  writeFileSync(files.runtime, envText({ DATABASE_URL: targets.runtime, ...values }), { mode: 0o600 });

async function club() {
  const organizationId = randomUUID();
  await migrator.query(
    "INSERT INTO organization (id, name) VALUES (?, 'Synthetic Club')",
    [organizationId]);
  await migrator.query(
    "INSERT INTO installation (id, nominated_email, organization_id, completed_at) VALUES (1, 'owner@club.example.org', ?, UTC_TIMESTAMP(3))",
    [organizationId]);
  return organizationId;
}

beforeAll(async () => {
  targets = await mariaDbTargets();
  migrator = await openSession(targets.migrator);
});
beforeEach(async () => {
  await migrator.query("DELETE FROM email_connection");
  await resetFoundation(migrator);
  work = mkdtempSync(join(tmpdir(), "rotapress-email-import-"));
  files = dataFiles(join(work, "rotapress-data"));
  mkdirSync(files.directory, { recursive: true });
});
afterEach(() => rmSync(work, { recursive: true, force: true }));
afterAll(async () => {
  await migrator.query("DELETE FROM email_connection");
  await migrator?.end();
});

describe("M08 email settings move from rotapress.env into the database", () => {
  it("imports once after owner setup, reads the account back, then removes every email line from the file", async () => {
    const organizationId = await club();
    // An account the owner already chose in Settings stays in use.
    const chosen = randomUUID();
    await migrator.query(
      `INSERT INTO email_connection (id, organization_id, name, provider, sender_name, sender_email, secret, is_default, verified_at)
       VALUES (?, ?, 'Chosen', 'resend', 'Club', 'news@club.example.org', ?, TRUE, UTC_TIMESTAMP(3))`,
      [chosen, organizationId, sealEmailSecret(key, `re_${randomBytes(16).toString("hex")}`, organizationId, chosen)]);
    runtime({ ...legacy, ROTAPRESS_CRON_KEY_SHA256: "a".repeat(64) });

    // An activation (run by the previous release's update task) saves the account but keeps the file.
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator, keepSettings: true })).toEqual({ outcome: "imported" });
    expect(settings().SMTP_PASSWORD).toBe(password);
    let saved = await accounts();
    expect(saved).toHaveLength(2);
    const imported = saved.find((row) => row.source === "installation")!;
    expect(imported).toMatchObject({ organizationId, isDefault: 0 });
    expect(imported.secret).not.toContain(password);
    expect(openEmailSecret(key, imported.secret, organizationId, imported.id)).toBe(password);

    // The new release's next run finds it saved, adds nothing and rewrites the file.
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "kept" });
    saved = await accounts();
    expect(saved).toHaveLength(2);
    const after = settings();
    expect(emailSettingKeys.filter((name) => name in after)).toEqual([]);
    expect(readFileSync(files.runtime, "utf8")).not.toContain(password);
    expect(after).toMatchObject({ APP_URL: legacy.APP_URL, INTEGRATION_ENCRYPTION_KEY: key, EMAIL_REMOTE_DELIVERY_ENABLED: "true",
      ROTAPRESS_CRON_KEY_SHA256: "a".repeat(64), DATABASE_URL: targets.runtime });
    if (process.platform !== "win32") expect(statSync(files.runtime).mode & 0o777).toBe(0o600);
    // Idempotent: nothing left to move.
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "none" });
    expect(await accounts()).toHaveLength(2);
    // Update notices keep using the account in use.
    expect(await emailSenderInUse(targets.runtime, key)).toMatchObject({ id: chosen, senderEmail: "news@club.example.org" });
  });

  it("before owner setup the imported account has no club yet and is the one in use", async () => {
    await migrator.query("INSERT INTO installation (id, nominated_email, claim_hash, claim_expires_at) VALUES (1, 'owner@club.example.org', ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))",
      ["b".repeat(64)]);
    runtime(legacy);
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "imported" });
    const [row] = await accounts();
    expect(row).toMatchObject({ organizationId: null, source: "installation", isDefault: 1 });
    expect(await emailSenderInUse(targets.runtime, key)).toMatchObject({
      provider: "smtp", senderName: "Synthetic Club", smtp: { host: "smtp.club.example.org", port: 587, username: "club" }, secret: password });
  });

  it("refuses incomplete settings before anything changes and keeps the file", async () => {
    await club();
    runtime({ ...legacy, SMTP_HOST: "127.0.0.1" });
    const before = readFileSync(files.runtime, "utf8");
    expect(() => checkEmailSettings(files)).toThrow("cannot be moved into the database");
    await expect(importEmailSettings({ files, migratorUrl: targets.migrator })).rejects.toThrow("cannot be moved");
    expect(readFileSync(files.runtime, "utf8")).toBe(before);
    expect(await accounts()).toHaveLength(0);
    // A file without a sender ("disabled") only loses the switch.
    runtime({ APP_URL: legacy.APP_URL, EMAIL_PROVIDER: "disabled", EMAIL_REMOTE_DELIVERY_ENABLED: "false" });
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "removed" });
    expect(settings()).not.toHaveProperty("EMAIL_PROVIDER");
  });

  it("EMAIL_REPLACE=\"yes\" replaces the account from installation, makes it the one in use, and leaves the file clean", async () => {
    const organizationId = await club();
    runtime(legacy);
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "imported" });
    const [installed] = await accounts();
    // The owner then chose another account, which later stopped working.
    const chosen = randomUUID();
    await migrator.query(
      `INSERT INTO email_connection (id, organization_id, name, provider, sender_name, sender_email, secret, is_default, verified_at)
       VALUES (?, ?, 'Chosen', 'resend', 'Club', 'news@club.example.org', ?, FALSE, UTC_TIMESTAMP(3))`,
      [chosen, organizationId, sealEmailSecret(key, `re_${randomBytes(16).toString("hex")}`, organizationId, chosen)]);
    // One statement would hit the unique "in use" key mid-update on MariaDB: clear first.
    await migrator.query("UPDATE email_connection SET is_default = FALSE");
    await migrator.query("UPDATE email_connection SET is_default = TRUE WHERE id = ?", [chosen]);
    // Without the marker, settings in the file never override the database.
    const rotated = `rotated-${randomBytes(8).toString("hex")}`;
    runtime({ ...legacy, SMTP_PASSWORD: rotated });
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "kept" });
    expect(openEmailSecret(key, (await accounts()).find((row) => row.id === installed!.id)!.secret, organizationId, installed!.id)).toBe(password);
    // With it, the owner gets back in without signing in first.
    runtime({ ...legacy, SMTP_PASSWORD: rotated, EMAIL_REPLACE: "yes" });
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator, keepSettings: true })).toEqual({ outcome: "kept" });
    expect(settings().EMAIL_REPLACE).toBe("yes");
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "replaced" });
    const after = await accounts();
    expect(after).toHaveLength(2);
    const replaced = after.find((row) => row.id === installed!.id)!;
    expect(replaced).toMatchObject({ source: "installation", isDefault: 1 });
    expect(after.find((row) => row.id === chosen)).toMatchObject({ isDefault: 0 });
    expect(openEmailSecret(key, replaced.secret, organizationId, replaced.id)).toBe(rotated);
    expect(emailSettingKeys.filter((name) => name in settings())).toEqual([]);
    expect(await emailSenderInUse(targets.runtime, key)).toMatchObject({ id: installed!.id, secret: rotated });
  });

  it("before owner setup the file's settings replace the saved account; a saved account the key cannot open is never stripped", async () => {
    await migrator.query("INSERT INTO installation (id, nominated_email, claim_hash, claim_expires_at) VALUES (1, 'owner@club.example.org', ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))",
      ["c".repeat(64)]);
    runtime(legacy);
    await importEmailSettings({ files, migratorUrl: targets.migrator });
    const changed = `changed-${randomBytes(8).toString("hex")}`;
    runtime({ ...legacy, SMTP_PASSWORD: changed });
    expect(await importEmailSettings({ files, migratorUrl: targets.migrator })).toEqual({ outcome: "replaced" });
    expect(await accounts()).toHaveLength(1);
    expect(await emailSenderInUse(targets.runtime, key)).toMatchObject({ secret: changed });

    // After setup, with a key that cannot open the saved account, the file is the only copy: keep it.
    const organizationId = randomUUID();
    await migrator.query("INSERT INTO organization (id, name) VALUES (?, 'Synthetic Club')", [organizationId]);
    await migrator.query("UPDATE installation SET organization_id = ?, completed_at = UTC_TIMESTAMP(3), claim_hash = NULL, claim_expires_at = NULL", [organizationId]);
    await migrator.query("UPDATE email_connection SET organization_id = ?", [organizationId]);
    runtime({ ...legacy, INTEGRATION_ENCRYPTION_KEY: "d".repeat(64) });
    const before = readFileSync(files.runtime, "utf8");
    await expect(importEmailSettings({ files, migratorUrl: targets.migrator })).rejects.toThrow("EMAIL_REPLACE");
    expect(readFileSync(files.runtime, "utf8")).toBe(before);
  });

  it("refuses a password or key the website could not save (over 256 bytes) before anything changes", async () => {
    await club();
    runtime({ ...legacy, SMTP_PASSWORD: "é".repeat(150) });
    expect(() => checkEmailSettings(files)).toThrow("256 bytes");
    expect(await accounts()).toHaveLength(0);
  });

  it("records each move for Settings → Updates without any value from the file", async () => {
    await club();
    writeFileSync(files.migrator, envText({ MIGRATION_DATABASE_URL: targets.migrator }));
    runtime(legacy);
    expect(await moveEmailSettings(files)).toMatchObject({ outcome: "imported" });
    const status = JSON.parse(readFileSync(files.updateStatus, "utf8"));
    expect(status.emailSettings).toMatchObject({ outcome: "imported", message: expect.stringContaining("now saved in the database") });
    expect(JSON.stringify(status)).not.toContain(password);
    expect(await moveEmailSettings(files)).toBeNull();
  });

  it("keeps the operator's other lines exactly", () => {
    const text = `# kept comment\nAPP_URL="https://club.example.org"\nEMAIL_PROVIDER="smtp"\nSMTP_PASSWORD="x y"\nexport EMAIL_FROM_NAME="Club"\nOTHER='keep # this'\n`;
    expect(withoutEmailSettings(text)).toBe(`# kept comment\nAPP_URL="https://club.example.org"\nOTHER='keep # this'\n`);
  });

  it("update notices send with the database account, and record when the database cannot be read", async () => {
    const organizationId = await club();
    const id = randomUUID();
    await migrator.query(
      `INSERT INTO email_connection (id, organization_id, source, name, provider, sender_name, sender_email, smtp, secret, is_default)
       VALUES (?, ?, 'installation', 'Club email', 'smtp', 'Synthetic Club', 'club@club.example.org', ?, ?, TRUE)`,
      [id, organizationId, JSON.stringify({ host: "smtp.club.example.org", port: 587, username: "club" }),
        sealEmailSecret(key, password, organizationId, id)]);
    runtime({ APP_URL: legacy.APP_URL, INTEGRATION_ENCRYPTION_KEY: key });
    const send = vi.fn(async () => ({ ok: true, message: "sent" }));
    const base = { files, kind: "updated", details: { from: "0.2.0", to: "0.3.0" }, ownerEmails: async () => ["owner@club.example.org"], send };
    expect(await notifyOwners({ ...base, senderInUse: emailSenderInUse })).toEqual({ notified: "sent", recipients: ["owner@club.example.org"] });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ ownerEmail: "owner@club.example.org",
        sender: expect.objectContaining({ provider: "smtp", senderEmail: "club@club.example.org", secret: password }) }),
      expect.objectContaining({ subject: expect.stringMatching(/^Synthetic Club: /u) }));
    // The database is unreachable: no fallback in the file, nothing sent, and the status says why.
    runtime({ APP_URL: legacy.APP_URL, INTEGRATION_ENCRYPTION_KEY: key, DATABASE_URL: "mariadb://nobody:wrong@127.0.0.1:9/none" });
    const unreachable = await notifyOwners({ ...base, cached: ["owner@club.example.org"], ownerEmails: async () => { throw new Error("down"); },
      senderInUse: emailSenderInUse });
    expect(unreachable).toMatchObject({ notified: "failed", recipients: ["owner@club.example.org"],
      note: expect.stringContaining("could not read the email account") });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
