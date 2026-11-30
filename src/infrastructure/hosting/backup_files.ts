import "server-only";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { z } from "zod";
import {
  automaticReasons,
  backupArchive,
  backupLimit,
  BackupUnavailable,
  listBackups,
} from "../../../scripts/release/backup_archive.mjs";

/** How many finished backups the backup task keeps (scripts/release/backup_task.mjs). */
export { backupLimit };

/*
 * The website's side of backups on shared Node hosting. It writes only the
 * owner's request (backup-request.json, a fixed name in the private data folder,
 * written atomically and never from browser input) and reads the backup task's
 * status and the finished backups. The scheduled task makes each backup with the
 * installer account outside this process.
 *
 * A download is addressed by an identifier derived from the backup's folder name
 * with a key only this installation holds, so download addresses cannot be
 * guessed or built from a date; the folder name and its path never leave the
 * server.
 */

const statusSchema = z.object({
  running: z
    .object({
      step: z.string().max(20),
      startedAt: z.iso.datetime(),
      requestedAt: z.iso.datetime().optional(),
    })
    .nullable()
    .optional(),
  lastResult: z
    .object({
      at: z.iso.datetime(),
      outcome: z.enum(["created", "failed"]),
      message: z.string().max(600),
    })
    .nullable()
    .optional(),
});
export type BackupStatus = z.infer<typeof statusSchema>;

const requestSchema = z.object({
  action: z.literal("backup"),
  requestedAt: z.iso.datetime(),
});

export type BackupSummary = {
  id: string;
  createdAt: string;
  kind: "owner" | "update" | "other";
  version: string | null;
  tables: number;
  rows: number;
  uploads: number;
  bytes: number;
};

export const downloadIdPattern = /^[A-Za-z0-9_-]{32}$/u;
// The backup task's maximum request age (scripts/release/backup_task.mjs).
const requestMaxAgeMs = 24 * 60 * 60_000;

export class BackupFiles {
  private readonly directory: string;
  private readonly backups: string;

  constructor(
    dataDirectory: string,
    private readonly downloadKey: string,
  ) {
    this.directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
    this.backups = path.join(this.directory, "backups");
  }

  private file(name: "backup-status.json" | "backup-request.json") {
    return path.join(this.directory, name);
  }

  private async readJson(name: "backup-status.json" | "backup-request.json"): Promise<unknown> {
    try {
      return JSON.parse(await readFile(this.file(name), "utf8"));
    } catch {
      return null;
    }
  }

  async status(): Promise<BackupStatus | null> {
    const parsed = statusSchema.safeParse(await this.readJson("backup-status.json"));
    return parsed.success ? parsed.data : null;
  }

  /**
   * The owner's request while the backup task has not taken it. The task drops a
   * request older than a day, so such a request reads as expired.
   */
  async pendingRequest(now = new Date()): Promise<{ requestedAt: string; expired: boolean } | null> {
    const parsed = requestSchema.safeParse(await this.readJson("backup-request.json"));
    if (!parsed.success) return null;
    const age = now.getTime() - Date.parse(parsed.data.requestedAt);
    return { requestedAt: parsed.data.requestedAt, expired: !(age < requestMaxAgeMs) };
  }

  /**
   * The backup task takes the request on its next run (within five minutes).
   * The temporary file is created exclusively and renamed over the request, which
   * replaces a link in its place instead of writing through it.
   */
  async request(userId: string, now = new Date()) {
    const target = this.file("backup-request.json");
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    const body = { id: randomUUID(), action: "backup", requestedAt: now.toISOString(), requestedBy: userId };
    await writeFile(temporary, `${JSON.stringify(body)}\n`, { mode: 0o600, flag: "wx" });
    try {
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  private idFor(name: string) {
    return createHmac("sha256", this.downloadKey)
      .update(`rotapress-backup-download\0${name}`)
      .digest("base64url")
      .slice(0, 32);
  }

  /** Finished backups, newest first, without folder names or paths. */
  list(limit = 30): BackupSummary[] {
    return listBackups(this.backups).slice(0, limit).map((backup) => ({
      id: this.idFor(backup.name),
      createdAt: backup.createdAt,
      kind: backup.reason === "owner" ? "owner" : automaticReasons.has(backup.reason) ? "update" : "other",
      version: backup.version,
      tables: backup.tables,
      rows: backup.rows,
      uploads: backup.uploads,
      bytes: backup.bytes,
    }));
  }

  /** The finished backup with this identifier, or null. */
  private find(id: string) {
    if (!downloadIdPattern.test(id)) return null;
    const presented = Buffer.from(id);
    return listBackups(this.backups).find((backup) => timingSafeEqual(Buffer.from(this.idFor(backup.name)), presented)) ?? null;
  }

  /** Whether a finished backup has this identifier. */
  has(id: string): boolean {
    return this.find(id) !== null;
  }

  /** The download of the backup with this identifier, or null when there is none. */
  async open(id: string): Promise<{ filename: string; createdAt: string; stream: Readable } | null> {
    const match = this.find(id);
    if (!match) return null;
    try {
      const { filename, stream } = await backupArchive(this.backups, match.name);
      return { filename, createdAt: match.createdAt, stream };
    } catch (error) {
      if (error instanceof BackupUnavailable) return null;
      throw error;
    }
  }
}
