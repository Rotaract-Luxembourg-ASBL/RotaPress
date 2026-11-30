import "server-only";
import { randomBytes } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
  RecoveryLinkRecords,
  RecoveryLinkState,
  RecoveryRequest,
  RecoveryResult,
} from "@/core/installation/RecoveryLinkService";

/*
 * The website's side of owner recovery links on shared Node hosting, in the
 * private data folder (mode 0600, written atomically, never through a link):
 *
 * - owner-recovery-links.json: the SHA-256 of each unexpired emailed link, its
 *   owner's user identifier and expiry, and the times of the last day's emails
 *   (with the session identifier for those a signed-in owner asked for);
 * - owner-recovery-request.json: the confirmed request for the scheduled task
 *   (scripts/release/owner_recovery_task.mjs), which takes and removes it;
 * - owner-recovery-status.json: the task's last result, read here.
 *
 * None of them holds an email address, a link or a claim: the link's secret is
 * only ever emailed, and the claim is that secret.
 */

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);
const linksSchema = z.object({
  links: z
    .array(
      z.object({ hash: sha256, userId: identifier, expiresAt: z.iso.datetime() }),
    )
    .max(20),
  attempts: z.array(z.iso.datetime()).max(50),
  sessionAttempts: z
    .array(z.object({ sessionId: identifier, at: z.iso.datetime() }))
    .max(200)
    .default([]),
});
const requestSchema = z.object({
  format: z.literal(1),
  id: z.uuid(),
  userId: identifier,
  claimHash: sha256,
  keepSessionId: identifier,
  requestedAt: z.iso.datetime(),
});
const statusSchema = z.object({
  format: z.literal(1),
  lastResult: z.object({
    requestId: z.uuid(),
    userId: identifier,
    sessionId: identifier,
    at: z.iso.datetime(),
    outcome: z.enum(["issued", "refused"]),
    recoveryId: z.uuid().nullable(),
    message: z.string().max(600),
  }),
});

type FileName =
  | "owner-recovery-links.json"
  | "owner-recovery-request.json"
  | "owner-recovery-status.json";

export class RecoveryLinkFiles implements RecoveryLinkRecords {
  private readonly directory: string;

  constructor(dataDirectory: string) {
    this.directory = path.resolve(/* turbopackIgnore: true */ dataDirectory);
  }

  async links(): Promise<RecoveryLinkState> {
    const parsed = linksSchema.safeParse(
      await this.readJson("owner-recovery-links.json"),
    );
    if (!parsed.success) return { links: [], attempts: [], sessionAttempts: [] };
    return {
      links: parsed.data.links.map((link) => ({
        ...link,
        expiresAt: new Date(link.expiresAt),
      })),
      attempts: parsed.data.attempts.map((at) => new Date(at)),
      sessionAttempts: parsed.data.sessionAttempts.map((attempt) => ({
        sessionId: attempt.sessionId,
        at: new Date(attempt.at),
      })),
    };
  }

  async saveLinks(state: RecoveryLinkState) {
    await this.write("owner-recovery-links.json", {
      links: state.links.slice(-20).map((link) => ({
        hash: link.hash,
        userId: link.userId,
        expiresAt: link.expiresAt.toISOString(),
      })),
      attempts: state.attempts.slice(-50).map((at) => at.toISOString()),
      sessionAttempts: state.sessionAttempts.slice(-200).map((attempt) => ({
        sessionId: attempt.sessionId,
        at: attempt.at.toISOString(),
      })),
    });
  }

  async pendingRequest(): Promise<RecoveryRequest | null> {
    const parsed = requestSchema.safeParse(
      await this.readJson("owner-recovery-request.json"),
    );
    if (!parsed.success) return null;
    const request = parsed.data;
    return {
      id: request.id,
      userId: request.userId,
      claimHash: request.claimHash,
      keepSessionId: request.keepSessionId,
      requestedAt: new Date(request.requestedAt),
    };
  }

  /** Replaces any earlier request: only the newest confirmed link counts. */
  async request(request: RecoveryRequest) {
    await this.write("owner-recovery-request.json", {
      format: 1,
      id: request.id,
      userId: request.userId,
      claimHash: request.claimHash,
      keepSessionId: request.keepSessionId,
      requestedAt: request.requestedAt.toISOString(),
    });
  }

  async result(): Promise<RecoveryResult | null> {
    const parsed = statusSchema.safeParse(
      await this.readJson("owner-recovery-status.json"),
    );
    if (!parsed.success) return null;
    const result = parsed.data.lastResult;
    return { ...result, at: new Date(result.at) };
  }

  private file(name: FileName) {
    return path.join(this.directory, name);
  }

  private async readJson(name: FileName): Promise<unknown> {
    try {
      return JSON.parse(await readFile(this.file(name), "utf8"));
    } catch {
      return null;
    }
  }

  /** The rename replaces a symbolic link itself and never writes through it. */
  private async write(name: FileName, value: unknown) {
    const target = this.file(name);
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value)}\n`, {
      mode: 0o600,
      flag: "wx",
    });
    try {
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}
