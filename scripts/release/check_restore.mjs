import { createWriteStream, existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseEnv } from "node:util";
import { createBackup } from "./backup.mjs";
import { backupArchive, withheldTables } from "./backup_archive.mjs";
import { pieceBytes } from "./restore_upload.mjs";
import { dataFiles, readSettings } from "./settings.mjs";

/*
 * The browser restore of release:check: the backup downloaded from Settings →
 * Backups is uploaded in pieces to the installer of a fresh data folder, exactly
 * as the restore page's script sends it, then restored into a database the owner
 * created by hand (the "Enter its details yourself" path; the installer journey
 * B03 covers the automatic one). The rehearsal's first download predates owner
 * setup, so it is refused; the owner then finishes setup (synthetic, in SQL) and
 * downloads again. The restored website then starts and answers. Synthetic data
 * only; everything binds to loopback.
 */

/**
 * @param {{ archive: string, filename: string, data: string, sourceData: string, siteUrl: string, origin: string,
 *   admin: import("mysql2/promise").Connection,
 *   start: (dataDir: string) => { exited: Promise<number | null>, child: import("node:child_process").ChildProcess },
 *   provision: (prefix: string) => Promise<{ database: string, migrator: { user: string, password: string },
 *     app: { user: string, password: string } }>,
 *   counts: (database: string) => Promise<Record<string, number>>, check: (condition: boolean, name: string, detail?: string) => void,
 *   pass: (name: string) => void,
 *   waitFor: (path: string, accept: (response: Response) => boolean, attempts?: number) => Promise<Response>,
 *   waitForPage: (path: string, headers: Record<string, string>, ready: (html: string) => boolean, attempts?: number) => Promise<string> }} options
 */
export async function rehearseInstallerRestore(options) {
  const { archive, filename, data, sourceData, siteUrl, origin, admin, start, provision, counts, check, pass, waitFor, waitForPage } = options;
  const target = await provision("rpcheck3_");
  let server = start(data);
  await waitFor("/install", (response) => response.status === 200);
  const key = readFileSync(join(data, "install-key.txt"), "utf8").split(/\r?\n/u)[0];
  const form = (fields) => ({ "content-type": "application/x-www-form-urlencoded", origin, body: new URLSearchParams(fields).toString() });
  const accepted = await fetch(`${origin}/install/key`, { method: "POST", headers: form({}), body: form({ key }).body, redirect: "manual" });
  const cookie = accepted.headers.get("set-cookie")?.split(";")[0] ?? "";
  const choice = await (await fetch(`${origin}/install/start`, { headers: { cookie } })).text();
  check(choice.includes("How do you want to start?") && choice.includes('href="/install/restore"'),
    "installer offers to restore a backup instead of starting fresh");
  const page = await (await fetch(`${origin}/install/restore`, { headers: { cookie } })).text();
  const csrf = /name="csrf" value="([^"]+)"/u.exec(page)?.[1] ?? "";
  const api = (path, body, type) => fetch(`${origin}${path}`, { method: "POST", body,
    headers: { cookie, origin, "content-type": type, "x-installer-fetch": "1", "x-installer-csrf": csrf } });

  // The restore page's script: begin, then pieces from where the file has reached.
  const send = async (path, name) => {
    const file = readFileSync(path);
    let state = await (await api("/install/restore/upload", JSON.stringify({ name, size: file.length }), "application/json")).json();
    for (let pieces = 0; !state.complete && !state.error && pieces < 10_000; pieces += 1)
      state = await (await api(`/install/restore/piece?offset=${state.received}`,
        file.subarray(state.received, Math.min(state.received + pieceBytes, file.length)), "application/octet-stream")).json();
    return state;
  };
  const foreign = await fetch(`${origin}/install/restore/upload`, { method: "POST", body: "{}",
    headers: { cookie, origin: "https://elsewhere.example", "content-type": "application/json", "x-installer-csrf": csrf } });
  check(foreign.status === 403, "backup upload refuses another website's request");
  const early = await send(archive, filename);
  check(/made before the club was set up/u.test(early.error ?? "") && !existsSync(join(data, "restore", "backup.tar.gz")),
    "installer refuses a backup made before owner setup, which holds no club", early.error ?? "accepted");
  // The owner finishes setup (synthetic: the club and its completed installation), then downloads again.
  await admin.query("INSERT INTO `rpcheck1_rotapress`.`organization` (id, name) VALUES (UUID(), 'Rehearsal Club')");
  await admin.query("UPDATE `rpcheck1_rotapress`.`installation` SET organization_id = (SELECT id FROM `rpcheck1_rotapress`.`organization`), " +
    "completed_at = UTC_TIMESTAMP(3), claim_hash = NULL, claim_expires_at = NULL");
  const source = dataFiles(sourceData);
  const made = await createBackup({ files: source, migratorUrl: readSettings(source.migrator).MIGRATION_DATABASE_URL, reason: "owner" });
  const download = await backupArchive(source.backups, basename(made.folder));
  const club = join(data, "..", download.filename);
  await pipeline(download.stream, createWriteStream(club));
  const state = await send(club, download.filename);
  const checked = await (await fetch(`${origin}/install/restore`, { headers: { cookie } })).text();
  check(state.complete === true && checked.includes(download.filename) && checked.includes("records"),
    "installer takes the downloaded backup in pieces and shows what it holds", state.error ?? "");

  const kept = await fetch(`${origin}/install/restore/continue`, { method: "POST", headers: { ...form({}), cookie },
    body: form({ csrf, siteUrl }).body, redirect: "manual" });
  check(kept.status === 303 && kept.headers.get("location") === "/install/review", "installer keeps the restored website's address");
  const manual = await (await fetch(`${origin}/install/manual`, { headers: { cookie } })).text();
  check(manual.includes("Connect your database") && manual.includes("Check and restore"), "installer restores into a database created by hand");
  const started = await fetch(`${origin}/install/manual`, { method: "POST", headers: { ...form({}), cookie }, redirect: "manual",
    body: form({ csrf, databaseHost: "127.0.0.1", databasePort: "53306", databaseName: target.database,
      migratorUser: target.migrator.user, migratorPassword: target.migrator.password,
      runtimeUser: target.app.user, runtimePassword: target.app.password }).body });
  const done = await waitForPage("/install/progress", { cookie }, (html) => !/ data-poll>/u.test(html), 480);
  const saved = parseEnv(readFileSync(join(sourceData, "rotapress.env"), "utf8"));
  const restored = parseEnv(readFileSync(join(data, "rotapress.env"), "utf8"));
  const cronKey = /Bearer ([A-Za-z0-9_-]{43})/u.exec(readFileSync(join(sourceData, "cron.curl"), "utf8"))?.[1] ?? "";
  check(started.status === 303 && done.includes("Your club is restored") && done.includes("Everyone signs in again after a restore"),
    "installer restores the club from the uploaded backup", (/<li>([^<]+)<\/li>|role="alert"[^>]*>([^<]+)/u.exec(done) ?? []).slice(1).join(""));
  check(restored.BETTER_AUTH_SECRET === saved.BETTER_AUTH_SECRET && restored.DATABASE_URL.includes(target.app.user) &&
    readFileSync(join(data, "cron.curl"), "utf8").includes(cronKey) && readFileSync(join(data, "cron-command.txt"), "utf8").includes("cron.curl") &&
    !existsSync(join(data, "restore")) && !existsSync(join(data, "rotapress.env.restoring")),
  "restored settings keep the club's keys with the new database account and the cron command; the uploaded file is removed");
  check(![saved.BETTER_AUTH_SECRET, saved.INTEGRATION_ENCRYPTION_KEY, cronKey, target.migrator.password, target.app.password]
    .some((secret) => done.includes(secret) || readFileSync(join(data, "install-progress.json"), "utf8").includes(secret)),
  "restore pages and progress hold no key or password");
  const [original, copy] = [await counts("rpcheck1_rotapress"), await counts(target.database)];
  // The audit log gains one entry: the restore itself.
  check(Object.entries(original).every(([table, total]) => copy[table] === (withheldTables.has(table) ? 0 : table === "audit_entry" ? total + 1 : total)),
    "browser restore loads every club table without sessions, codes or connection tokens");
  await server.exited;
  server = start(data);
  await waitFor("/api/health", (response) => response.status === 200, 240);
  pass("website restored in the browser starts with /api/health 200");
  server.child.kill();
  await server.exited;
}
