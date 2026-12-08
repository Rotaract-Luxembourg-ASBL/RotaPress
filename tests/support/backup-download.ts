import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { gzipSync } from "node:zlib";
import { readMariaDbMigrations } from "../../scripts/mariadb/migrations.mjs";
import { backupArchive } from "../../scripts/release/backup_archive.mjs";
import { readArchive, syntheticSettings, writeSyntheticBackup } from "./backup-fixture";

/*
 * Downloads in the exact format of Settings → Backups, from synthetic backups with
 * this release's migration history, and a ustar writer to rebuild them with one
 * entry changed. No real club data.
 */

export const cronKey = randomBytes(32).toString("base64url");
/** The website's settings in a download: the synthetic ones with the hash of `key` for the cron endpoint. */
export const settingsWithCronKey = (key = cronKey) =>
  `${syntheticSettings.runtime}\nROTAPRESS_CRON_KEY_SHA256="${createHash("sha256").update(key).digest("hex")}"\n`;

/** The download (.tar.gz) of a synthetic backup, with its entries in archive order. */
export async function syntheticDownload(backups: string, name = "rotapress-20261130T120000Z", uploads = 2) {
  const made = writeSyntheticBackup(backups, name, { uploads });
  writeFileSync(join(made.folder, "settings", "cron.curl"),
    `url = "https://club.example.org/api/jobs"\nheader = "Authorization: Bearer ${cronKey}"\n`);
  writeFileSync(join(made.folder, "settings", "rotapress.env"), settingsWithCronKey());
  const manifestPath = join(made.folder, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.migrations = readMariaDbMigrations().map(({ tag, checksum }, position) => ({ tag, position, checksum }));
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const download = await backupArchive(backups, name);
  const archive = await buffer(download.stream);
  const entries = [...readArchive(archive)].map(([entry, body]) => ({ name: entry, body }));
  return { archive, entries, root: entries[0]!.name.slice(0, -1), uploads: made.uploads };
}

export type TarEntry = { name: string; body?: Buffer; type?: string; linkname?: string; size?: number };

function header({ name, body = Buffer.alloc(0), type, linkname = "", size }: TarEntry) {
  const block = Buffer.alloc(512);
  const octal = (value: number, length: number) => `${value.toString(8).padStart(length - 1, "0")}\0`;
  block.write(name, 0, 100, "utf8");
  block.write(octal(0o600, 8), 100);
  block.write(octal(0, 8), 108);
  block.write(octal(0, 8), 116);
  block.write(octal(size ?? body.length, 12), 124);
  block.write(octal(0, 12), 136);
  block.fill(32, 148, 156);
  block.write(type ?? (name.endsWith("/") ? "5" : "0"), 156);
  block.write(linkname, 157, 100, "utf8");
  block.write("ustar\0", 257);
  block.write("00", 263);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return block;
}

/** A gzipped ustar archive of `entries`, then the two zero blocks and `trailer`. */
export function tarGzip(entries: TarEntry[], trailer: Buffer = Buffer.alloc(0)) {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const body = entry.body ?? Buffer.alloc(0);
    parts.push(header(entry), body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024), trailer]));
}
