import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { upsert } from "@engine";
import { rateLimit } from "@schema/auth";
import type { Database } from "@/infrastructure/database/client";
import { DomainError } from "./authorization/AuthorizationService";

export class RequestLimiter {
  constructor(private readonly db: Database) {}

  async consume(
    scope: string,
    identity: string,
    max: number,
    windowSeconds = 60,
  ): Promise<void> {
    const key = `app:${scope}:${createHash("sha256").update(identity).digest("hex")}`;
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
}
