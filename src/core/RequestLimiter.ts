import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { upsert } from "@engine";
import { rateLimit } from "@schema/auth";
import type { Database } from "@/infrastructure/database/client";
import {
  DomainError,
  type Transaction,
} from "./authorization/AuthorizationService";

/**
 * The longest window any application limit may use. These rows share Better
 * Auth's rate-limit table, whose cleanup deletes rows older than its longest
 * rule window; `limiterRetention` (core/auth/limiter_retention.ts) declares
 * this window to Better Auth so longer application windows are not cut short.
 */
export const longestLimiterWindow = 24 * 60 * 60;

/** The stored key of one bucket; exported for tests that age a bucket. */
export const limiterKey = (scope: string, identity: string) =>
  `app:${scope}:${createHash("sha256").update(identity).digest("hex")}`;

export type LimitBucket = {
  scope: string;
  identity: string;
  max: number;
  windowSeconds: number;
};

export class RequestLimiter {
  constructor(private readonly db: Database) {}

  async consume(
    scope: string,
    identity: string,
    max: number,
    windowSeconds = 60,
  ): Promise<void> {
    if (windowSeconds > longestLimiterWindow)
      throw new Error("A limiter window exceeds the retained window.");
    const key = limiterKey(scope, identity);
    const now = Date.now();
    const cutoff = now - windowSeconds * 1000;
    const expired = sql`${rateLimit.lastRequest} < ${cutoff}`;
    const count = await this.db.transaction(async (tx) => {
      // The upsert locks this key's row, so the count read below is this request's.
      await upsert(
        tx,
        rateLimit,
        { id: randomUUID(), key, count: 1, lastRequest: now },
        {
          target: rateLimit.key,
          set: {
            count: sql`case when ${expired} then 1 else ${rateLimit.count} + 1 end`,
            lastRequest: sql`case when ${expired} then ${now} else ${rateLimit.lastRequest} end`,
          },
        },
      );
      const [row] = await tx
        .select({ count: rateLimit.count })
        .from(rateLimit)
        .where(eq(rateLimit.key, key));
      return row?.count ?? 0;
    });
    if (count > max) {
      throw new DomainError(
        "RATE_LIMITED",
        "Too many requests. Please wait a minute.",
        429,
      );
    }
  }

  /**
   * Counts one use of every bucket, or of none when any of them is already
   * full, and says which happened. It runs on the caller's transaction: it
   * needs no second connection while that transaction holds locks, and its
   * counts roll back with it. Callers pass the buckets in one fixed order.
   */
  async admit(tx: Transaction, buckets: LimitBucket[]): Promise<boolean> {
    const now = Date.now();
    for (const bucket of buckets) {
      if (bucket.windowSeconds > longestLimiterWindow)
        throw new Error("A limiter window exceeds the retained window.");
      const [row] = await tx
        .select({ count: rateLimit.count, lastRequest: rateLimit.lastRequest })
        .from(rateLimit)
        .where(eq(rateLimit.key, limiterKey(bucket.scope, bucket.identity)));
      if (
        row &&
        row.lastRequest >= now - bucket.windowSeconds * 1000 &&
        row.count >= bucket.max
      )
        return false;
    }
    for (const bucket of buckets) {
      const expired = sql`${rateLimit.lastRequest} < ${now - bucket.windowSeconds * 1000}`;
      await upsert(
        tx,
        rateLimit,
        {
          id: randomUUID(),
          key: limiterKey(bucket.scope, bucket.identity),
          count: 1,
          lastRequest: now,
        },
        {
          target: rateLimit.key,
          set: {
            count: sql`case when ${expired} then 1 else ${rateLimit.count} + 1 end`,
            lastRequest: sql`case when ${expired} then ${now} else ${rateLimit.lastRequest} end`,
          },
        },
      );
    }
    return true;
  }

  /** Whether a bucket is already full, without counting or creating a row. */
  async full(
    scope: string,
    identity: string,
    max: number,
    windowSeconds = 60,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ count: rateLimit.count, lastRequest: rateLimit.lastRequest })
      .from(rateLimit)
      .where(eq(rateLimit.key, limiterKey(scope, identity)));
    return (
      row !== undefined &&
      row.lastRequest >= Date.now() - windowSeconds * 1000 &&
      row.count >= max
    );
  }
}
