import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/*
 * The website's side of automatic updates on shared Node hosting. It reads the
 * status written by the updater (the scheduled task, outside this process) and
 * writes only the owner's choices: automatic updates on or off, and a request to
 * update or check now. It never holds installer credentials and never installs.
 * Files live in the private data folder, mode 0600, written atomically.
 */

const text = (max: number) => z.string().max(max);
const statusSchema = z.object({
  taskSeenAt: z.iso.datetime().optional(),
  layout: z.enum(["stable", "single"]).optional(),
  signing: z.boolean().optional(),
  lastCheck: z
    .object({
      at: z.iso.datetime(),
      outcome: z.enum(["current", "available", "failed", "refused"]),
      message: text(600),
    })
    .nullable()
    .optional(),
  available: z
    .object({
      version: text(40),
      publishedAt: z.iso.datetime().optional(),
      // Shown as a link: release notes on HTTPS only.
      notesUrl: z
        .url({ protocol: /^https$/u })
        .max(300)
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  running: z
    .object({ version: text(40), step: text(20), startedAt: z.iso.datetime() })
    .nullable()
    .optional(),
  lastResult: z
    .object({
      at: z.iso.datetime(),
      kind: text(30),
      from: text(40).nullable(),
      to: text(40),
      message: text(800),
      notified: z.enum(["sent", "failed", "skipped"]),
      // Why the owners were not emailed (no account in use, database unreadable).
      notifyNote: text(300).optional(),
    })
    .nullable()
    .optional(),
  // Email settings found in rotapress.env and moved into the database (email_import.mjs).
  emailSettings: z
    .object({
      at: z.iso.datetime(),
      outcome: z.enum(["imported", "kept", "replaced", "removed", "failed"]),
      message: text(600),
    })
    .nullable()
    .optional(),
});
export type UpdateStatus = z.infer<typeof statusSchema>;

const requestSchema = z.object({
  action: z.enum(["update", "check"]),
  requestedAt: z.iso.datetime(),
});
export type UpdateRequest = z.infer<typeof requestSchema>;

export class UpdateFiles {
  private readonly directory: string;
  private readonly releaseRoot: string;

  constructor(dataDirectory: string, releaseRoot: string) {
    this.directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
    this.releaseRoot = path.resolve(/* turbopackIgnore: true */ releaseRoot);
  }

  private file(name: string) {
    return path.join(this.directory, name);
  }

  private async readJson(name: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(this.file(name), "utf8"));
    } catch {
      return null;
    }
  }

  private async write(name: string, value: unknown) {
    const target = this.file(name);
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
    try {
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async status(): Promise<UpdateStatus | null> {
    const parsed = statusSchema.safeParse(await this.readJson("update-status.json"));
    return parsed.success ? parsed.data : null;
  }

  async automatic(): Promise<boolean> {
    const saved = (await this.readJson("update-settings.json")) as { automatic?: unknown } | null;
    return saved?.automatic !== false;
  }

  async setAutomatic(automatic: boolean, userId: string, now = new Date()) {
    await this.write("update-settings.json", { automatic, changedAt: now.toISOString(), changedBy: userId });
  }

  async pendingRequest(): Promise<UpdateRequest | null> {
    const parsed = requestSchema.safeParse(await this.readJson("update-request.json"));
    return parsed.success ? parsed.data : null;
  }

  /**
   * The update task takes the request on its next run (within a minute). Checks
   * run in the website (UpdateCheck); "check" remains for older pages.
   */
  async request(action: "update" | "check", userId: string, now = new Date()) {
    await this.write("update-request.json", {
      id: randomUUID(),
      action,
      requestedAt: now.toISOString(),
      requestedBy: userId,
    });
  }

  /** The running release's version, from its RELEASE.json. */
  version(): string {
    try {
      const release = JSON.parse(readFileSync(path.join(this.releaseRoot, "RELEASE.json"), "utf8")) as { version?: unknown };
      return typeof release.version === "string" ? release.version.slice(0, 40) : "unknown";
    } catch {
      return "unknown";
    }
  }

  /** Whether the release runs from the stable application folder (releases/<name>/ beside current.json). */
  layout(): "stable" | "single" {
    const root = path.dirname(path.dirname(this.releaseRoot));
    return path.basename(path.dirname(this.releaseRoot)) === "releases" &&
      existsSync(path.join(root, "current.json"))
      ? "stable"
      : "single";
  }

  /**
   * The Cron Jobs command for the update task, with this process's Node binary.
   * Null when a path cannot be quoted safely for the cron shell.
   */
  command(): string | null {
    const cli =
      this.layout() === "stable"
        ? path.join(path.dirname(path.dirname(this.releaseRoot)), "rotapress.mjs")
        : path.join(this.releaseRoot, "rotapress.mjs");
    const unsafe = process.platform === "win32" ? /["$`\r\n]/u : /["$`\\\r\n]/u;
    const parts = [process.execPath, cli, this.directory];
    if (parts.some((part) => unsafe.test(part))) return null;
    return `"${process.execPath}" "${cli}" update --scheduled --data "${this.directory}"`;
  }
}
