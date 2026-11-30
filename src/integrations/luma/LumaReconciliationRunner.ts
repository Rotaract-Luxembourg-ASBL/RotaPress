import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, lt, lte, or, sql } from "drizzle-orm";
import {
  affectedRows,
  sqlNow,
  sqlNowPlusSeconds,
  updateReturning,
} from "@engine";
import { lumaReconciliationJob as jobs } from "@schema/luma-jobs";
import { DomainError } from "../../core/authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import { LumaRequestError } from "./LumaClient";
import { LumaGuestSyncService } from "./LumaGuestSyncService";
import { LumaReconciliationJobs } from "./LumaReconciliationJobs";

/** Read-only provider reconciliation using the same bounded local worker as other jobs. */
export class LumaReconciliationRunner {
  constructor(
    private readonly db: Database,
    private readonly jobs: LumaReconciliationJobs,
    private readonly sync: LumaGuestSyncService,
  ) {}
  async runBatch(limit = 5) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new Error("INVALID_JOB_BATCH_SIZE");
    const result = {
      processed: 0,
      succeeded: 0,
      cancelled: 0,
      failed: 0,
      deferred: 0,
    };
    const leaseExpired = and(
      eq(jobs.status, "processing"),
      lte(jobs.leaseExpiresAt, sqlNow()),
    );
    const exhausted = await this.db
      .update(jobs)
      .set({
        status: "failed",
        finishedAt: sqlNow(),
        leaseToken: null,
        leaseExpiresAt: null,
        errorCode: "ATTEMPTS_EXHAUSTED",
      })
      .where(
        and(
          gte(jobs.attempts, 3),
          or(eq(jobs.status, "pending"), leaseExpired),
        ),
      );
    result.failed += affectedRows(exhausted);
    for (let index = 0; index < limit; index++) {
      const lease = randomUUID();
      // One locked candidate per transaction; concurrent workers skip it.
      const job = await this.db.transaction(async (tx) => {
        const [candidate] = await tx
          .select({
            id: jobs.id,
            eventId: jobs.eventId,
            sourceId: jobs.sourceId,
            sessionId: jobs.sessionId,
            requestedBy: jobs.requestedBy,
            linkVersion: jobs.linkVersion,
          })
          .from(jobs)
          .where(
            and(
              lt(jobs.attempts, 3),
              or(
                and(
                  eq(jobs.status, "pending"),
                  lte(jobs.availableAt, sqlNow()),
                ),
                leaseExpired,
              ),
            ),
          )
          .orderBy(asc(jobs.availableAt), asc(jobs.createdAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!candidate) return null;
        await tx
          .update(jobs)
          .set({
            status: "processing",
            attempts: sql`${jobs.attempts} + 1`,
            leaseToken: lease,
            leaseExpiresAt: sqlNowPlusSeconds(120),
          })
          .where(eq(jobs.id, candidate.id));
        return candidate;
      });
      if (!job) break;
      result.processed++;
      const owned = and(
        eq(jobs.id, job.id),
        eq(jobs.leaseToken, lease),
        eq(jobs.status, "processing"),
      );
      try {
        const actor = await this.jobs.identity(job.sessionId, job.requestedBy);
        await this.sync.reconcile(
          actor,
          job.eventId,
          {
            sourceId: job.sourceId,
            expectedVersion: job.linkVersion,
            requestId: randomUUID(),
            confirmed: true,
          },
          this.jobs.execution(job.id, lease),
        );
        result.succeeded++;
      } catch (error) {
        const transient =
          error instanceof LumaRequestError
            ? [
                "REQUEST_FAILED",
                "RATE_LIMITED",
                "PROVIDER_UNAVAILABLE",
              ].includes(error.code)
            : error instanceof DomainError
              ? ["RATE_LIMITED", "SYNC_RATE_LIMITED"].includes(error.code)
              : true;
        if (transient) {
          const final = sql`${jobs.attempts} >= 3`;
          const [retry] = await updateReturning(
            this.db,
            jobs,
            {
              status: sql`case when ${final} then 'failed' else 'pending' end`,
              finishedAt: sql`case when ${final} then ${sqlNow()} else null end`,
              availableAt: sqlNowPlusSeconds(65),
              leaseToken: null,
              leaseExpiresAt: null,
              errorCode: sql`case when ${final} then 'ATTEMPTS_EXHAUSTED' else 'RETRY_PENDING' end`,
            },
            owned,
            { status: jobs.status },
          );
          if (retry?.status === "pending") result.deferred++;
          if (retry?.status === "failed") result.failed++;
        } else {
          const provider =
            error instanceof LumaRequestError ||
            (error instanceof DomainError && error.code === "EVENT_MISMATCH");
          const status = provider ? "failed" : "cancelled";
          const access =
            error instanceof DomainError &&
            [
              "SYNC_ACCESS_CHANGED",
              "ACCESS_DENIED",
              "EVENT_ACCESS_DENIED",
              "EVENT_NOT_FOUND",
              "GOOGLE_SESSION_REQUIRED",
              "AUTH_METHOD_REQUIRED",
              "VERIFIED_IDENTITY_REQUIRED",
            ].includes(error.code);
          const code = provider
            ? "PROVIDER_REJECTED"
            : access
              ? "ACCESS_CHANGED"
              : "CONFIGURATION_CHANGED";
          const changed = await this.db
            .update(jobs)
            .set({
              status,
              finishedAt: sqlNow(),
              leaseToken: null,
              leaseExpiresAt: null,
              errorCode: code,
            })
            .where(owned);
          result[status] += affectedRows(changed);
        }
      }
    }
    return result;
  }
}
