import "server-only";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withTransactionLock } from "@engine";
import { user } from "@schema/auth";
import { installation, membership, ownerRecovery } from "@schema/club";
import type { Database } from "../../infrastructure/database/client";
import { AuditRepository } from "../audit/AuditRepository";
import {
  DomainError,
  requireRecentActor,
  requireVerifiedActor,
  type DatabaseExecutor,
  type TrustedActor,
} from "../authorization/AuthorizationService";

/*
 * Owner recovery started from the browser on shared hosting, where the owner may
 * have no Terminal. A request from the public recovery page only emails a link to
 * the owner email the installer recorded; the visitor learns nothing and nothing
 * changes. Opening that link and signing in with the same verified email (under
 * the club's normal sign-in rules) asks the scheduled task, which holds the
 * installer account, to do what `rotapress.mjs recover-owner` does: revoke the
 * owner's other sessions and issue a 15-minute claim. The website account cannot
 * issue claims (owner_recovery is insert-protected). The claim is the link's own
 * secret, which only the owner's mailbox and browser hold, and it is redeemed by
 * the existing RecoveryService.
 */

/** A recovery link works for one hour, like a setup link. */
export const recoveryLinkLifetimeMs = 60 * 60_000;
/**
 * Emails to the owner, failed ones included, so requests cannot flood the
 * mailbox. Anonymous requests share one allowance, which someone who knows the
 * owner email can use up; each signed-in session of the recorded owner has its
 * own, which nobody else can touch.
 */
export const recoveryLinkEmailsPerHour = 3;
export const recoveryLinkEmailsPerDay = 10;
/** The task drops a request it has not taken by then (scripts/release/owner_recovery_task.mjs). */
export const recoveryRequestMaxAgeMs = 30 * 60_000;
const resultShownMs = 2 * 60 * 60_000;
const taskLateAfterMs = 20 * 60_000;
const hourMs = 60 * 60_000;
const dayMs = 24 * hourMs;
const lockKey = "owner-recovery-links";

export const recoveryLinkEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));
export const recoveryLinkSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

/** Never shown to the person asking: the page says the same thing every time. */
export type RecoveryLinkOutcome = "sent" | "ignored" | "limited" | "undelivered";

export type RecoveryLinkMailer = {
  sendOwnerRecoveryLink(email: string, link: string): Promise<void>;
};

export type RecoveryLink = { hash: string; userId: string; expiresAt: Date };
export type RecoveryLinkState = {
  links: RecoveryLink[];
  /** Emails asked for without signing in. */
  attempts: Date[];
  /** Emails asked for by a signed-in session of the recorded owner. */
  sessionAttempts: { sessionId: string; at: Date }[];
};
/** A signed-in session of the recorded owner, with its own email allowance. */
export type RecoveryLinkSession = { userId: string; sessionId: string };
export type RecoveryRequest = {
  id: string;
  userId: string;
  /** SHA-256 of the link's secret, which becomes the recovery claim. */
  claimHash: string;
  /** The session that opened the link and confirmed; the task keeps it. */
  keepSessionId: string;
  requestedAt: Date;
};
export type RecoveryResult = {
  requestId: string;
  userId: string;
  /** The session that confirmed; only it sees the result. */
  sessionId: string;
  at: Date;
  outcome: "issued" | "refused";
  recoveryId: string | null;
  message: string;
};

/** Private files in the shared-hosting data folder: hashes, identifiers and times only. */
export type RecoveryLinkRecords = {
  links(): Promise<RecoveryLinkState>;
  saveLinks(state: RecoveryLinkState): Promise<void>;
  pendingRequest(): Promise<RecoveryRequest | null>;
  request(request: RecoveryRequest): Promise<void>;
  result(): Promise<RecoveryResult | null>;
};
/** When the scheduled task last ran (update-status.json), or null if never. */
export type RecoveryTaskClock = { lastRunAt(): Promise<string | null> };

export type RecoveryProgress = {
  available: boolean;
  state: "none" | "waiting" | "ready" | "refused" | "expired" | "completed";
  /** Whether this browser holds an opened recovery link. */
  link: boolean;
  requestedAt: string | null;
  expiresAt: string | null;
  message: string | null;
  task: { state: "ok" | "missing" | "late"; lastRunAt: string | null };
};

const digest = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");
const sameHash = (left: string, right: string) =>
  left.length === 64 &&
  right.length === 64 &&
  timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));

/** The installer's owner email, when exactly one verified, approved owner has it. */
async function recordedOwner(executor: DatabaseExecutor) {
  const owners = await executor
    .select({
      userId: user.id,
      email: user.email,
      organizationId: membership.organizationId,
    })
    .from(installation)
    .innerJoin(
      membership,
      eq(membership.organizationId, installation.organizationId),
    )
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(
        eq(installation.id, 1),
        isNotNull(installation.completedAt),
        eq(membership.role, "owner"),
        eq(membership.status, "approved"),
        eq(user.emailVerified, true),
        sql`lower(${user.email}) = lower(${installation.nominatedEmail})`,
      ),
    );
  return owners.length === 1 ? owners[0]! : null;
}

export class RecoveryLinkService {
  private readonly audit = new AuditRepository();

  constructor(
    private readonly db: Database,
    private readonly mailer: RecoveryLinkMailer,
    private readonly appUrl: string,
    /** Null without a release's data folder: only the scheduled task can finish a recovery. */
    private readonly records: RecoveryLinkRecords | null,
    private readonly task: RecoveryTaskClock | null,
    private readonly now = () => new Date(),
  ) {}

  get available(): boolean {
    return this.records !== null;
  }

  /**
   * Whether `actor` is a current, recently signed-in session of the recorded
   * owner, which asks for links under its own allowance.
   */
  async recordedOwnerSession(actor: TrustedActor): Promise<boolean> {
    if (!this.records || !actor.emailVerified || !recent(actor)) return false;
    const owner = await recordedOwner(this.db);
    return (
      owner?.userId === actor.userId &&
      owner.email.trim().toLowerCase() === actor.email.trim().toLowerCase()
    );
  }

  /**
   * Emails a recovery link when `input` is the recorded owner email. Runs after
   * the response is sent; changes no session, claim or permission. With
   * `session`, the email counts against that session's allowance instead of the
   * anonymous one.
   */
  async request(
    input: unknown,
    session?: RecoveryLinkSession,
  ): Promise<RecoveryLinkOutcome> {
    const email = recoveryLinkEmail.parse(input);
    const records = this.records;
    if (!records) return "ignored";
    const owner = await recordedOwner(this.db);
    if (
      !owner ||
      owner.email.trim().toLowerCase() !== email ||
      (session && session.userId !== owner.userId)
    )
      return "ignored";
    const secret = randomBytes(32).toString("base64url");
    // The lock orders the records' read and write across application processes.
    // The email is sent after it is released: nothing waits on the mail server.
    const recorded = await this.db.transaction(async (tx) =>
      withTransactionLock(tx, lockKey, true, async () => {
        const now = this.now();
        const state = await records.links();
        const counted = session
          ? state.sessionAttempts
              .filter((attempt) => attempt.sessionId === session.sessionId)
              .map((attempt) => attempt.at)
          : state.attempts;
        const ages = counted.map((at) => now.getTime() - at.getTime());
        if (
          ages.filter((age) => age < hourMs).length >= recoveryLinkEmailsPerHour ||
          ages.filter((age) => age < dayMs).length >= recoveryLinkEmailsPerDay
        )
          return false;
        const lastDay = (at: Date) => now.getTime() - at.getTime() < dayMs;
        // Every unexpired link keeps working, so a request by someone else never
        // cancels the link the owner is using.
        await records.saveLinks({
          links: [
            ...state.links.filter(
              (link) =>
                link.userId === owner.userId &&
                link.expiresAt.getTime() > now.getTime(),
            ),
            {
              hash: digest(secret),
              userId: owner.userId,
              expiresAt: new Date(now.getTime() + recoveryLinkLifetimeMs),
            },
          ],
          attempts: [
            ...state.attempts.filter(lastDay),
            ...(session ? [] : [now]),
          ],
          sessionAttempts: [
            ...state.sessionAttempts.filter((attempt) => lastDay(attempt.at)),
            ...(session ? [{ sessionId: session.sessionId, at: now }] : []),
          ],
        });
        return true;
      }),
    );
    if (!recorded.acquired || !recorded.value) return "limited";
    try {
      await this.mailer.sendOwnerRecoveryLink(
        owner.email,
        `${this.appUrl}/recovery#recovery=${secret}`,
      );
    } catch {
      // The recorded link was never delivered; it expires unused.
      return "undelivered";
    }
    await this.audit.record(this.db, {
      organizationId: owner.organizationId,
      actorUserId: null,
      action: "owner.recovery.link_sent",
      targetId: owner.userId,
    });
    return "sent";
  }

  /**
   * The owner opened the link and signed in: asks the scheduled task to revoke
   * the owner's other sessions and issue the claim. The link stops working, and
   * so does every other recovery link.
   */
  async start(actor: TrustedActor, link: string): Promise<RecoveryProgress> {
    requireVerifiedActor(actor);
    requireRecentActor(actor);
    const records = this.availableRecords();
    const secret = recoveryLinkSecret.safeParse(link);
    if (!secret.success) this.reject();
    const task = await this.taskState();
    if (task.state === "missing")
      throw new DomainError(
        "RECOVERY_TASK_MISSING",
        "Recovery from this page is finished by the update task, which is not set up on this website. Add it under Settings → Updates (a second line in Cron Jobs), then open your recovery link again. Your link keeps working until it expires.",
        409,
      );
    const hash = digest(secret.data);
    const locked = await this.db.transaction(async (tx) =>
      withTransactionLock(tx, lockKey, true, async () => {
        const now = this.now();
        const owner = await recordedOwner(tx);
        const state = await records.links();
        const match = state.links.find((candidate) =>
          sameHash(candidate.hash, hash),
        );
        if (
          !owner ||
          !match ||
          owner.userId !== actor.userId ||
          match.userId !== actor.userId ||
          owner.email.trim().toLowerCase() !==
            actor.email.trim().toLowerCase() ||
          match.expiresAt.getTime() <= now.getTime()
        )
          this.reject();
        const id = randomUUID();
        await this.audit.record(tx, {
          organizationId: owner.organizationId,
          actorUserId: actor.userId,
          action: "owner.recovery.link_confirmed",
          targetId: id,
        });
        await records.saveLinks({ ...state, links: [] });
        await records.request({
          id,
          userId: actor.userId,
          claimHash: hash,
          keepSessionId: actor.sessionId,
          requestedAt: now,
        });
      }),
    );
    if (!locked.acquired)
      throw new DomainError(
        "RECOVERY_BUSY",
        "Another recovery request is being saved. Try again in a moment.",
        409,
      );
    return this.progress(actor, true);
  }

  /**
   * What the recovery page shows: a recovery in progress only to the session
   * that started it, and the update task's last run only to the recorded owner.
   * Another session of the same owner, such as one on a lost device, sees none.
   */
  async progress(
    actor: TrustedActor,
    hasLink: boolean,
  ): Promise<RecoveryProgress> {
    requireVerifiedActor(actor);
    const records = this.records;
    const owner = records ? await recordedOwner(this.db) : null;
    const task = await this.taskState();
    const progress: RecoveryProgress = {
      available: records !== null,
      state: "none",
      link: hasLink,
      requestedAt: null,
      expiresAt: null,
      message: null,
      task: owner?.userId === actor.userId ? task : { ...task, lastRunAt: null },
    };
    if (!records || owner?.userId !== actor.userId) return progress;
    const now = this.now().getTime();
    const pending = await records.pendingRequest();
    if (pending?.userId === actor.userId) {
      if (pending.keepSessionId !== actor.sessionId) return progress;
      const expired =
        now - pending.requestedAt.getTime() > recoveryRequestMaxAgeMs;
      return {
        ...progress,
        state: expired ? "expired" : "waiting",
        requestedAt: pending.requestedAt.toISOString(),
      };
    }
    const result = await records.result();
    if (
      !result ||
      result.userId !== actor.userId ||
      result.sessionId !== actor.sessionId ||
      now - result.at.getTime() > resultShownMs
    )
      return progress;
    if (result.outcome === "refused" || !result.recoveryId)
      return { ...progress, state: "refused", message: result.message };
    const [claim] = await this.db
      .select({
        usedAt: ownerRecovery.usedAt,
        expiresAt: ownerRecovery.expiresAt,
      })
      .from(ownerRecovery)
      .where(
        and(
          eq(ownerRecovery.id, result.recoveryId),
          eq(ownerRecovery.userId, actor.userId),
        ),
      );
    if (!claim) return progress;
    return {
      ...progress,
      state: claim.usedAt
        ? "completed"
        : claim.expiresAt.getTime() <= now
          ? "expired"
          : "ready",
      expiresAt: claim.expiresAt.toISOString(),
    };
  }

  private async taskState(): Promise<RecoveryProgress["task"]> {
    const lastRunAt = (await this.task?.lastRunAt()) ?? null;
    const seen = lastRunAt ? Date.parse(lastRunAt) : Number.NaN;
    return {
      state: Number.isNaN(seen)
        ? "missing"
        : this.now().getTime() - seen > taskLateAfterMs
          ? "late"
          : "ok",
      lastRunAt,
    };
  }

  private availableRecords(): RecoveryLinkRecords {
    if (!this.records)
      throw new DomainError(
        "RECOVERY_LINKS_UNAVAILABLE",
        "Recovery links are available on shared hosting only.",
        404,
      );
    return this.records;
  }

  private reject(): never {
    throw new DomainError(
      "RECOVERY_LINK_INVALID",
      "This recovery link has expired, was already used or belongs to another account. Sign in with the owner email, or ask for a new link on this page.",
      409,
    );
  }
}

function recent(actor: TrustedActor): boolean {
  try {
    requireRecentActor(actor);
    return true;
  } catch {
    return false;
  }
}
