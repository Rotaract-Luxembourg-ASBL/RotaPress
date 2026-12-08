import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { restoreBackup } from "../../scripts/release/backup.mjs";
import { startInstaller } from "../../scripts/release/installer.mjs";
import { BackupRefused, noSpace, readBackupArchive } from "../../scripts/release/restore_archive.mjs";
import {
  beginUpload, markStarted, pieceBytes, readUpload, restorePaths, startedMessage, UploadRefused,
} from "../../scripts/release/restore_upload.mjs";
import { dataFiles } from "../../scripts/release/settings.mjs";
import { syntheticSettings } from "../support/backup-fixture";
import { cronKey, settingsWithCronKey, syntheticDownload, tarGzip, type TarEntry } from "../support/backup-download";

/*
 * C15 restoring a backup in the shared-hosting installer: the uploaded download is
 * untrusted and accepted only in the exact shape Settings → Backups writes (no
 * links, names outside its folder, extra or oversized members, changed contents or
 * backups from a newer release); the upload endpoints need the installer session,
 * its form token and the same origin, are rate limited and bounded, and refuse
 * once a job runs or the installation is finished; another file never replaces
 * one whose rows may be in the database; a restore never overwrites existing
 * settings or uploads. The database round trip is M12.
 */

const notBackup = /not a RotaPress backup/u;
const damaged = /damaged or incomplete/u;
const unexpected = /never contains/u;
let work: string;
let download: Awaited<ReturnType<typeof syntheticDownload>>;

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), "rotapress-installer-restore-"));
  download = await syntheticDownload(join(work, "backups"));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

const save = (archive: Buffer, name = "upload.tar.gz") => {
  const path = join(work, name);
  writeFileSync(path, archive);
  return path;
};
/** The download rebuilt with `change` applied to its entries. */
const variant = (change: (entries: TarEntry[]) => TarEntry[], trailer?: Buffer) =>
  save(tarGzip(change(download.entries.map((entry) => ({ ...entry }))), trailer));
const at = (name: string) => `${download.root}/${name}`;
const replace = (entries: TarEntry[], name: string, body: Buffer) =>
  entries.map((entry) => (entry.name === at(name) ? { ...entry, body } : entry));
/** The refusal's message (the unpacked folder is new each time, as the installer makes it). */
const refusal = (path: string, options: { target?: string; budget?: number } = { target: join(work, "unpacked") }) => {
  if (options.target) rmSync(options.target, { recursive: true, force: true });
  return readBackupArchive(path, options).then(() => null, (error: unknown) => {
    expect(error).toBeInstanceOf(BackupRefused);
    return (error as Error).message;
  });
};

describe("C15 backup archives uploaded to the installer", () => {
  it("accepts the download from Settings → Backups and unpacks only what a restore needs", async () => {
    const path = save(download.archive);
    const peek = await readBackupArchive(path);
    expect(peek.summary).toMatchObject({ createdAt: "2026-11-30T12:00:00.000Z", version: "0.1.40", uploads: 2 });
    const target = join(work, "unpacked");
    await readBackupArchive(path, { target });
    expect(readdirSync(target).sort()).toEqual(["database.jsonl", "manifest.json", "settings", "uploads"]);
    expect(readdirSync(join(target, "settings")).sort()).toEqual(["cron.curl", "rotapress.env"]);
    expect(readdirSync(join(target, "uploads")).sort()).toEqual(download.uploads.map((upload) => upload.name).sort());
    expect(readFileSync(join(target, "settings", "cron.curl"), "utf8")).toContain(cronKey);
  });

  it("refuses files that are not a backup download", async () => {
    expect(await refusal(save(Buffer.from("not a backup")))).toMatch(damaged);
    expect(await refusal(save(gzipSync(Buffer.alloc(4096, 65))))).toMatch(notBackup);
    // A backup folder packed by hand still holds sessions and tokens: only downloads are accepted.
    const manifest = JSON.parse(String(download.entries[1]!.body));
    delete manifest.download;
    expect(await refusal(variant((entries) => replace(entries, "manifest.json", Buffer.from(JSON.stringify(manifest)))))).toMatch(notBackup);
    expect(await refusal(variant((entries) => entries.map((entry) => ({ ...entry, name: entry.name.replace(download.root, "club-backup") })))))
      .toMatch(notBackup);
    // The manifest comes first, before anything is written.
    expect(await refusal(variant((entries) => [entries[0]!, ...entries.slice(2), entries[1]!]))).toMatch(notBackup);
  });

  it("refuses names outside the backup's folder, links and members a backup never holds", async () => {
    const upload = download.uploads[0]!.name;
    const cases: ((entries: TarEntry[]) => TarEntry[])[] = [
      (entries) => [...entries, { name: at("../escaped.txt"), body: Buffer.from("x") }],
      (entries) => [...entries, { name: at("uploads/../../escaped.webp"), body: Buffer.from("x") }],
      (entries) => [...entries, { name: "/tmp/escaped.txt", body: Buffer.from("x") }],
      // Links in place of files a restore reads: refused as links, not later as the wrong size.
      (entries) => entries.map((entry) => (entry.name === at("settings/cron.curl") ? { name: entry.name, type: "2", linkname: "/etc/passwd" } : entry)),
      (entries) => entries.map((entry) => (entry.name === at("database.jsonl") ? { name: entry.name, type: "1", linkname: at("manifest.json") } : entry)),
      (entries) => entries.map((entry) => (entry.name === at(`uploads/${upload}`) ? { name: entry.name, type: "2", linkname: "../../x" } : entry)),
      (entries) => [...entries, { name: at("settings/migrator.env"), body: Buffer.from(syntheticSettings.migrator) }],
      (entries) => [...entries, { name: at("notes.txt"), body: Buffer.from("x") }],
      (entries) => [...entries, entries.find((entry) => entry.name === at("database.jsonl"))!],
    ];
    for (const change of cases) expect(await refusal(variant(change))).toMatch(unexpected);
    expect(existsSync(join(work, "escaped.txt")) || existsSync(join(work, "escaped.webp"))).toBe(false);
  });

  it("refuses members whose size or contents differ from the manifest", async () => {
    const [first] = download.uploads;
    const original = download.entries.find((entry) => entry.name === at(`uploads/${first!.name}`))!.body;
    const changed = Buffer.from(original);
    changed[0] = changed[0]! ^ 1;
    const database = download.entries.find((entry) => entry.name === at("database.jsonl"))!.body;
    const cases: [(entries: TarEntry[]) => TarEntry[], RegExp][] = [
      [(entries) => replace(entries, `uploads/${first!.name}`, Buffer.concat([original, Buffer.from("more")])), unexpected],
      [(entries) => replace(entries, `uploads/${first!.name}`, changed), damaged],
      [(entries) => replace(entries, "database.jsonl", Buffer.from(String(database).replace("Synthetic Club", "Synthetic Clux"))), damaged],
      [(entries) => entries.filter((entry) => entry.name !== at(`uploads/${first!.name}`)), damaged],
      [(entries) => replace(entries, "settings/rotapress.env", Buffer.from('APP_URL="https://club.example.org"\n')), damaged],
      [(entries) => replace(entries, "settings/cron.curl", Buffer.from('url = "https://club.example.org/api/jobs"\n')), damaged],
      // A header that claims more than the website ever stores.
      [(entries) => [...entries.slice(0, 2), { name: at("settings/rotapress.env"), size: 512 * 1024 }], unexpected],
    ];
    for (const [change, message] of cases) expect(await refusal(variant(change))).toMatch(message);
  });

  it("refuses a backup from a newer release, a truncated archive and data after its end", async () => {
    const manifest = JSON.parse(String(download.entries[1]!.body));
    manifest.migrations.push({ tag: "9999_from_the_future", position: manifest.migrations.length, checksum: "0".repeat(64) });
    expect(await refusal(variant((entries) => replace(entries, "manifest.json", Buffer.from(JSON.stringify(manifest))))))
      .toBe("This backup comes from a newer or different release. Restore it with that release.");
    expect(await refusal(save(download.archive.subarray(0, download.archive.length - 40)))).toMatch(damaged);
    expect(await refusal(variant((entries) => entries, Buffer.from("trailing data")))).toMatch(unexpected);
  });

  it("refuses what a download never holds, a club not yet set up and settings that do not belong together", async () => {
    const manifest = JSON.parse(String(download.entries[1]!.body));
    const withTable = (name: string, rows: number, extra: object = {}) => Buffer.from(JSON.stringify({ ...manifest, ...extra,
      database: { ...manifest.database, tables: { ...manifest.database.tables, [name]: { ...manifest.database.tables[name], rows } } } }));
    // Packed by hand with an empty download note: the sessions it lists are refused.
    expect(await refusal(variant((entries) => replace(entries, "manifest.json", withTable("session", 1, { download: {} })))))
      .toMatch(unexpected);
    expect(await refusal(variant((entries) => replace(entries, "manifest.json", withTable("organization", 0)))))
      .toBe("This backup was made before the club was set up, so it holds nothing to restore. Choose Start fresh instead.");
    // The cron key must be the one whose hash the website's settings hold.
    const otherKey = settingsWithCronKey(randomBytes(32).toString("base64url"));
    expect(await refusal(variant((entries) => replace(entries, "settings/rotapress.env", Buffer.from(otherKey))))).toMatch(damaged);
    // Email settings from before they moved into the database must be complete enough to move.
    const email = `${settingsWithCronKey()}EMAIL_PROVIDER="smtp"\n`;
    expect(await refusal(variant((entries) => replace(entries, "settings/rotapress.env", Buffer.from(email)))))
      .toBe("The email settings saved in this backup are incomplete, so it cannot be restored here.");
  });

  it("accepts tar's record padding after the end, but no more than 10 KiB of it", async () => {
    expect(await refusal(variant((entries) => entries, Buffer.alloc(8 * 1024)))).toBeNull();
    expect(await refusal(variant((entries) => entries, Buffer.alloc(64 * 1024)))).toMatch(unexpected);
  });

  it("stops before writing more than the free space allows", async () => {
    expect(await refusal(save(download.archive), { target: join(work, "unpacked"), budget: 2048 })).toBe(noSpace);
  });
});

describe("C15 installer upload endpoints", () => {
  let server: Server;
  let base: string;
  let files: ReturnType<typeof dataFiles>;
  let cookie: string;
  let csrf: string;

  beforeEach(async () => {
    files = dataFiles(join(work, "rotapress-data"));
    server = startInstaller({ env: { ...process.env, ROTAPRESS_DATA_DIR: files.directory }, listen: false, exitAfterInstall: false });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const key = readFileSync(files.installKey, "utf8").split(/\r?\n/u)[0]!;
    const signedIn = await fetch(`${base}/install/key`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: base }, body: new URLSearchParams({ key }) });
    cookie = /rotapress_install=[^;]+/u.exec(signedIn.headers.get("set-cookie") ?? "")![0];
    const page = await (await fetch(`${base}/install/restore`, { headers: { cookie } })).text();
    csrf = /name="csrf" value="([^"]+)"/u.exec(page)![1]!;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  const call = (path: string, body: string | Buffer, extra: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: "POST", body: typeof body === "string" ? body : new Uint8Array(body), headers: {
      cookie, origin: base, "x-installer-fetch": "1", "x-installer-csrf": csrf,
      "content-type": typeof body === "string" ? "application/json" : "application/octet-stream", ...extra } });
  const begin = (size: number, extra: Record<string, string> = {}) =>
    call("/install/restore/upload", JSON.stringify({ name: "rotapress-backup-20261130T120000Z.tar.gz", size }), extra);
  const piece = (offset: number, body: Buffer) => call(`/install/restore/piece?offset=${offset}`, body);

  it("needs the installer session, its form token and the same origin", async () => {
    expect((await begin(1000, { cookie: "" })).status).toBe(401);
    expect((await begin(1000, { "x-installer-csrf": "forged" })).status).toBe(403);
    expect((await begin(1000, { origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await call("/install/restore/upload", "name=x", { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect(existsSync(restorePaths(files).folder)).toBe(false);
  });

  it("uploads in pieces, continues where it stopped and shows the checked backup", async () => {
    const archive = download.archive;
    const half = Math.floor(archive.length / 2);
    expect(await (await begin(archive.length)).json()).toEqual({ received: 0, complete: false });
    // A piece that is not where the file has reached is not written.
    expect(await (await piece(7, archive.subarray(7, half))).json()).toEqual({ received: 0, complete: false });
    expect(await (await piece(0, archive.subarray(0, half))).json()).toEqual({ received: half, complete: false });
    // Choosing the same file again continues there.
    expect(await (await begin(archive.length)).json()).toEqual({ received: half, complete: false });
    expect(await (await piece(half, archive.subarray(half))).json()).toEqual({ received: archive.length, complete: true });
    const page = await (await fetch(`${base}/install/restore`, { headers: { cookie } })).text();
    expect(page).toContain("RotaPress 0.1.40");
    expect(page).toContain("2 files");
    // The upload's record holds no setting from the archive.
    const state = readFileSync(restorePaths(files).state, "utf8");
    for (const secret of [cronKey, "synthetic-auth-secret", "runtime-password"]) {
      expect(state).not.toContain(secret);
      expect(page).not.toContain(secret);
    }
  });

  it("refuses oversized uploads and pieces, and removes a backup it cannot use", async () => {
    expect((await begin(9 * 1024 ** 3)).status).toBe(413);
    expect((await begin(download.archive.length)).status).toBe(200);
    expect((await piece(0, Buffer.alloc(pieceBytes + 1))).status).toBe(413);
    const manifest = JSON.parse(String(download.entries[1]!.body));
    manifest.migrations.push({ tag: "9999_from_the_future", position: manifest.migrations.length, checksum: "0".repeat(64) });
    const newer = tarGzip(download.entries.map((entry) =>
      (entry.name === `${download.root}/manifest.json` ? { ...entry, body: Buffer.from(JSON.stringify(manifest)) } : entry)));
    expect((await begin(newer.length)).status).toBe(200);
    expect(await (await piece(0, newer)).json()).toEqual({
      error: "This backup comes from a newer or different release. Restore it with that release." });
    expect(readUpload(files)).toBeNull();
    expect((await begin(12)).status).toBe(200);
    expect(await (await piece(0, Buffer.from("plain text 1"))).json()).toEqual({ error: expect.stringMatching(notBackup) });
  });

  it("limits upload requests, telling the page how long to wait before it continues", async () => {
    const statuses: number[] = [];
    for (let index = 0; index < 240; index += 1) statuses.push((await begin(1000)).status);
    expect(statuses.every((status) => status === 200)).toBe(true);
    const limited = await begin(1000);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: expect.any(String), wait: expect.any(Number) });
  });

  const form = (path: string) => fetch(`${base}${path}`, { method: "POST", redirect: "manual",
    headers: { cookie, origin: base, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrf, siteUrl: "https://club.example.org" }) });
  const everyRequest = async () => [await begin(download.archive.length), await piece(0, download.archive.subarray(0, 10)),
    await form("/install/restore/discard"), await form("/install/restore/continue")].map((response) => response.status);

  it("answers 409 to uploads, pieces, discards and continues while a job runs and once installed", async () => {
    expect((await begin(download.archive.length)).status).toBe(200);
    const now = new Date().toISOString();
    writeFileSync(files.progress, JSON.stringify({ id: "job", kind: "restore-manual", pid: process.pid, state: "running",
      startedAt: now, heartbeatAt: now, steps: [], failure: null, result: null }));
    expect(await everyRequest()).toEqual([409, 409, 409, 409]);
    expect(readUpload(files)).toMatchObject({ received: 0, complete: false });
    rmSync(files.progress);
    writeFileSync(files.runtime, 'APP_URL="https://club.example.org"\n');
    expect(await everyRequest()).toEqual([409, 409, 409, 409]);
    // Once installed, the restore folder is removed: it would hold a copy of the backup.
    expect(existsSync(restorePaths(files).folder)).toBe(false);
  });

  it("keeps the uploaded backup once a restore began loading its rows", async () => {
    const archive = download.archive;
    expect((await begin(archive.length)).status).toBe(200);
    expect(await (await piece(0, archive)).json()).toEqual({ received: archive.length, complete: true });
    markStarted(files);
    const discard = await form("/install/restore/discard");
    expect(discard.status).toBe(409);
    expect(await discard.text()).toContain(startedMessage);
    const other = await call("/install/restore/upload", JSON.stringify({ name: "another.tar.gz", size: 1000 }));
    expect([other.status, await other.json()]).toEqual([409, { error: startedMessage }]);
    const page = await (await fetch(`${base}/install/restore`, { headers: { cookie } })).text();
    expect(page).not.toContain("Choose another file");
    expect(readUpload(files)).toMatchObject({ complete: true });
  });
});

describe("C15 one upload at a time", () => {
  /** The refusal `work` throws, or null. */
  const refusedBy = (work: () => unknown) => {
    try {
      work();
      return null;
    } catch (error) {
      expect(error).toBeInstanceOf(UploadRefused);
      return error as UploadRefused;
    }
  };

  it("never replaces an upload once a job started after the request's own check", () => {
    const files = dataFiles(join(work, "rotapress-data"));
    mkdirSync(files.directory, { recursive: true });
    const free = () => null;
    expect(beginUpload(files, { name: "first.tar.gz", size: 100 }, { free })).toMatchObject({ name: "first.tar.gz", received: 0 });
    // A second tab's body arrived after the installer checked; a restore has started meanwhile.
    expect(refusedBy(() => beginUpload(files, { name: "second.tar.gz", size: 200 }, { free, busy: () => true })))
      .toMatchObject({ status: 409 });
    expect(readUpload(files)).toMatchObject({ name: "first.tar.gz" });
  });
});

describe("C15 restore refusals before the database", () => {
  it("never restores over existing settings or uploads, and changes nothing", async () => {
    const target = join(work, "unpacked");
    await readBackupArchive(save(download.archive), { target });
    const files = dataFiles(join(work, "rotapress-data"));
    // Unreachable accounts: the refusals come before any connection.
    const options = { files, folder: target, migratorUrl: "mariadb://cp_rotapressmigrator:x@127.0.0.1:1/cp_rotapress",
      runtimeUrl: "mariadb://cp_rotapressapp:x@127.0.0.1:1/cp_rotapress" };
    mkdirSync(files.uploads, { recursive: true });
    writeFileSync(files.runtime, 'APP_URL="https://existing.example.org"\n');
    await expect(restoreBackup(options)).rejects.toThrow("Move the existing settings away before restoring. Nothing was changed.");
    rmSync(files.runtime);
    writeFileSync(join(files.uploads, download.uploads[0]!.name), "existing");
    await expect(restoreBackup(options)).rejects.toThrow("Restore needs an empty uploads folder. Nothing was changed.");
    expect(readFileSync(join(files.uploads, download.uploads[0]!.name), "utf8")).toBe("existing");
    expect(existsSync(files.runtime) || existsSync(files.migrator) || existsSync(files.cron)).toBe(false);
  });
});
