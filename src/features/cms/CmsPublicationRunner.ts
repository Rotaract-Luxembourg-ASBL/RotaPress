import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, lt, lte, or, sql } from "drizzle-orm";
import {
  affectedRows,
  sqlNow,
  sqlNowPlusSeconds,
  updateReturning,
} from "@engine";
import { cmsContent, cmsVariant } from "@schema/cms";
import { FeatureAvailability } from "../../core/features/FeatureAvailability";
import { cmsPublicationJob } from "@schema/publication-jobs";
import {
  DomainError,
  type ResolveScheduledActor,
} from "../../core/authorization/AuthorizationService";
import { AuditRepository } from "../../core/audit/AuditRepository";
import type { Database } from "../../infrastructure/database/client";
import { CmsScopePolicy } from "./CmsScopePolicy";
import { CmsService } from "./CmsService";

type Claim = {
  id: string;
  contentId: string;
  requestedBy: string;
  sessionId: string;
};

/** Bounded database-only work, invoked by the existing local jobs command. */
export class CmsPublicationRunner {
  private readonly audit = new AuditRepository();
  constructor(
    private readonly db: Database,
    private readonly cms: CmsService,
    private readonly scope: CmsScopePolicy,
    private readonly resolveActor: ResolveScheduledActor,
  ) {}

  private async identity(job: Claim) {
    const current = await this.resolveActor(job.sessionId, job.requestedBy);
    if (!current || current.expiresAt.getTime() <= Date.now())
      throw new DomainError(
        "SCHEDULE_ACCESS",
        "The requesting session is no longer available.",
        403,
      );
    return current.actor;
  }
  async runBatch(limit = 5) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new Error("INVALID_JOB_BATCH_SIZE");
    const result = {
      processed: 0,
      published: 0,
      cancelled: 0,
      failed: 0,
      deferred: 0,
    };
    const jobs = cmsPublicationJob;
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
      const claim = await this.db.transaction(
        async (tx): Promise<Claim | null> => {
          const [candidate] = await tx
            .select({
              id: jobs.id,
              contentId: jobs.contentId,
              requestedBy: jobs.requestedBy,
              sessionId: jobs.sessionId,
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
              leaseExpiresAt: sqlNowPlusSeconds(60),
            })
            .where(eq(jobs.id, candidate.id));
          return candidate;
        },
      );
      if (!claim) break;
      result.processed++;
      try {
        const actor = await this.identity(claim);
        const published = await this.db.transaction(async (tx) => {
          // Same organization lock/order as draft edits, publication and schedule cancellation.
          const scope = await this.scope.lock(
            actor,
            claim.contentId,
            "cms.publish",
            tx,
          );
          const [job] = await tx
            .select()
            .from(cmsPublicationJob)
            .where(eq(cmsPublicationJob.id, claim.id))
            .for("update");
          if (
            !job ||
            job.status !== "processing" ||
            job.leaseToken !== lease ||
            job.leaseExpiresAt!.getTime() <= Date.now()
          )
            return false;
          const current = await this.identity(claim);
          const [content] = await tx
            .select({ eventId: cmsContent.eventId })
            .from(cmsContent)
            .where(
              and(
                eq(cmsContent.id, job.contentId),
                eq(cmsContent.organizationId, job.organizationId),
              ),
            );
          if (content?.eventId)
            await new FeatureAvailability(this.db).requireQueuedWork(
              job.organizationId,
              "events",
              job.createdAt,
              tx,
            );
          if (scope.organizationId !== job.organizationId)
            throw new DomainError(
              "SCHEDULE_ACCESS",
              "The organization changed.",
              403,
            );
          const [variant] = await tx
            .select()
            .from(cmsVariant)
            .where(eq(cmsVariant.id, job.variantId));
          if (
            !variant ||
            variant.draftRevisionId !== job.revisionId ||
            variant.publicationVersion !== job.publicationVersion
          )
            throw new DomainError(
              "SCHEDULE_STALE",
              "The reviewed content changed.",
              409,
            );
          await this.cms.publishRevision(
            current,
            {
              id: job.contentId,
              locale: variant.locale,
              expectedRevisionId: job.revisionId,
            },
            tx,
          );
          await tx
            .update(cmsPublicationJob)
            .set({
              status: "succeeded",
              finishedAt: new Date(),
              errorCode: null,
              leaseToken: null,
              leaseExpiresAt: null,
            })
            .where(eq(cmsPublicationJob.id, job.id));
          await this.audit.record(tx, {
            organizationId: job.organizationId,
            actorUserId: current.userId,
            action: "cms.publication.completed",
            targetId: job.contentId,
          });
          return true;
        });
        if (published) result.published++;
      } catch (error) {
        if (error instanceof DomainError) {
          const access = [
            "SCHEDULE_ACCESS",
            "ACCESS_DENIED",
            "GOOGLE_SESSION_REQUIRED",
            "AUTH_METHOD_REQUIRED",
            "VERIFIED_IDENTITY_REQUIRED",
            "CONTENT_NOT_FOUND",
            "EVENT_NOT_FOUND",
            "EVENT_ACCESS_DENIED",
            "EVENT_ARCHIVED",
            "EVENT_CANCELLED",
            "EVENT_MODULE_DISABLED",
            "FEATURE_DISABLED",
            "FEATURE_WORK_CANCELLED",
          ].includes(error.code);
          const code =
            error.code === "SCHEDULE_STALE" || error.code === "CONTENT_ARCHIVED"
              ? "CONTENT_CHANGED"
              : access
                ? "ACCESS_CHANGED"
                : "PUBLICATION_INVALID";
          const status =
            code === "PUBLICATION_INVALID" ? "failed" : "cancelled";
          const rows = await updateReturning(
            this.db,
            cmsPublicationJob,
            {
              status,
              finishedAt: new Date(),
              errorCode: code,
              leaseToken: null,
              leaseExpiresAt: null,
            },
            and(
              eq(cmsPublicationJob.id, claim.id),
              eq(cmsPublicationJob.leaseToken, lease),
              eq(cmsPublicationJob.status, "processing"),
            ),
            { id: cmsPublicationJob.id },
          );
          result[status] += rows.length;
        } else {
          // No raw SQL/auth/media exceptions in history or logs. Three attempts total.
          const final = sql`${jobs.attempts} >= 3`;
          const [retry] = await updateReturning(
            this.db,
            jobs,
            {
              status: sql`case when ${final} then 'failed' else 'pending' end`,
              finishedAt: sql`case when ${final} then ${sqlNow()} else null end`,
              availableAt: sqlNowPlusSeconds(60),
              leaseToken: null,
              leaseExpiresAt: null,
              errorCode: sql`case when ${final} then 'ATTEMPTS_EXHAUSTED' else 'RETRY_PENDING' end`,
            },
            and(
              eq(jobs.id, claim.id),
              eq(jobs.leaseToken, lease),
              eq(jobs.status, "processing"),
            ),
            { status: jobs.status },
          );
          if (retry?.status === "failed") result.failed++;
          if (retry?.status === "pending") result.deferred++;
        }
      }
    }
    return result;
  }
}
