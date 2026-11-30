import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

/*
 * Synthetic backup folders in the format of scripts/release/backup.mjs, and a
 * reader for downloaded archives (ustar inside gzip). No real club data.
 */

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export const syntheticSettings = {
  runtime: [
    'DATABASE_ENGINE="mariadb"',
    'DATABASE_URL="mariadb://cpuser_rotapressapp:runtime-password-1234@localhost:3306/cpuser_rotapress"',
    'APP_URL="https://club.example.org"',
    'BETTER_AUTH_SECRET="synthetic-auth-secret-for-backup-tests-0123456789"',
    'INTEGRATION_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"',
    'ROTAPRESS_DATA_DIR="/home/cpuser/rotapress-data"',
  ].join("\n"),
  migrator: 'MIGRATION_DATABASE_URL="mariadb://cpuser_rotapressmigrator:migrator-password-5678@localhost:3306/cpuser_rotapress"\n',
  cron: 'url = "https://club.example.org/api/jobs"\nheader = "Authorization: Bearer cron-key"\n',
};

/** Live credentials in the synthetic database that a download must never hold. */
export const syntheticCredentials = {
  session: "live-session-token-0123456789",
  code: "otp-code-482913",
  accessToken: "rpo_live-access-token-0123",
  refreshToken: "rpr_live-refresh-token-0123",
  googleAccess: "google-access-token-0123",
  googleRefresh: "google-refresh-token-0123",
  googleId: "google-id-token-0123",
};

/** Writes a finished backup folder `backups/<name>` and returns its upload names. */
export function writeSyntheticBackup(
  backups: string,
  name: string,
  { reason = "owner", uploads = 2, createdAt = "2026-11-30T12:00:00.000Z" } = {},
) {
  const folder = join(backups, name);
  mkdirSync(join(folder, "uploads"), { recursive: true });
  mkdirSync(join(folder, "settings"), { recursive: true });
  const rows = [
    { t: "account", r: ["account-1", "user-1", "google", syntheticCredentials.googleAccess, syntheticCredentials.googleRefresh,
      syntheticCredentials.googleId, "2026-11-30 13:00:00.000", "2026-12-30 12:00:00.000"] },
    { t: "oauth_access_token", r: ["access-1", syntheticCredentials.accessToken, "session-1"] },
    { t: "oauth_refresh_token", r: ["refresh-1", syntheticCredentials.refreshToken, "session-1"] },
    { t: "organization", r: ["org-1", "Synthetic Club"] },
    { t: "page", r: ["page-1", "Home"] },
    { t: "page", r: ["page-2", "Events"] },
    { t: "session", r: ["session-1", syntheticCredentials.session, "user-1"] },
    { t: "verification", r: ["verification-1", "sign-in-otp-owner@club.example.org", syntheticCredentials.code] },
  ];
  const lines = rows.map((line) => `${JSON.stringify(line)}\n`);
  const database = lines.join("");
  const table = (name: string, columns: string[]) => {
    const text = lines.filter((_, index) => rows[index]!.t === name).join("");
    return { columns, rows: rows.filter((row) => row.t === name).length, sha256: sha256(text) };
  };
  writeFileSync(join(folder, "database.jsonl"), database);
  const files = Array.from({ length: uploads }, (_, index) => {
    const fileName = `${randomUUID()}.webp`;
    const content = Buffer.from(`synthetic image ${index} `.repeat(40 + index * 30));
    writeFileSync(join(folder, "uploads", fileName), content);
    return { name: fileName, size: content.length, sha256: sha256(content) };
  });
  writeFileSync(join(folder, "settings", "rotapress.env"), syntheticSettings.runtime);
  writeFileSync(join(folder, "settings", "migrator.env"), syntheticSettings.migrator);
  writeFileSync(join(folder, "settings", "cron.curl"), syntheticSettings.cron);
  const manifest = {
    format: "rotapress-mariadb-backup",
    version: 1,
    createdAt,
    reason,
    release: { version: "0.1.40" },
    migrations: [{ tag: "0000_base", position: 0, checksum: "x" }],
    database: {
      sha256: sha256(database),
      tables: {
        account: table("account", ["id", "user_id", "provider_id", "access_token", "refresh_token", "id_token",
          "access_token_expires_at", "refresh_token_expires_at"]),
        oauth_access_token: table("oauth_access_token", ["id", "token", "session_id"]),
        oauth_refresh_token: table("oauth_refresh_token", ["id", "token", "session_id"]),
        organization: table("organization", ["id", "name"]),
        page: table("page", ["id", "title"]),
        session: table("session", ["id", "token", "user_id"]),
        verification: table("verification", ["id", "identifier", "value"]),
      },
    },
    uploads: files,
    settings: ["rotapress.env", "migrator.env", "cron.curl"],
  };
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { folder, uploads: files, database };
}

/** Reads a .tar.gz download into entry name → content (directories end with /). */
export function readArchive(gzipped: Buffer) {
  const tar = gunzipSync(gzipped);
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start: number, length: number) =>
      header.subarray(start, start + length).toString("utf8").replace(/\0.*$/su, "");
    const name = field(0, 100);
    const size = Number.parseInt(field(124, 12).trim() || "0", 8);
    const stored = header.subarray(148, 156).toString("utf8");
    const check = Buffer.from(header);
    check.fill(32, 148, 156);
    const sum = check.reduce((total, byte) => total + byte, 0);
    if (Number.parseInt(stored, 8) !== sum || field(257, 6) !== "ustar") throw new Error(`Bad tar header for ${name}`);
    entries.set(name, Buffer.from(tar.subarray(offset + 512, offset + 512 + size)));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}
