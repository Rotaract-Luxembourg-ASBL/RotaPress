import "server-only";
import { and, count, eq, gte, notExists, sql } from "drizzle-orm";
import { alias } from "@engine";
import { formWebhookDelivery } from "@schema/form-webhooks";
import type { DatabaseExecutor } from "../../core/authorization/AuthorizationService";

/**
 * A webhook pauses when this many notices in a row have used up all their
 * attempts. An address that stopped answering then costs no more of each
 * run's time, and someone is told to look at it.
 */
export const pauseAfterFailedNotices = 3;

/**
 * The webhooks that are paused: those with enough failed notices and no notice
 * sent since. Saving a webhook's settings cancels its failed notices, and a
 * notice sent again counts as waiting, so either starts it again.
 */
export async function pausedWebhooks(
  db: DatabaseExecutor,
  only?: string,
): Promise<Set<string>> {
  const failed = alias(formWebhookDelivery, "failed_notice");
  const sent = alias(formWebhookDelivery, "sent_notice");
  const rows = await db
    .select({ webhookId: failed.webhookId, total: count() })
    .from(failed)
    .where(
      and(
        eq(failed.status, "failed"),
        only ? eq(failed.webhookId, only) : undefined,
        notExists(
          db
            .select({ one: sql`1` })
            .from(sent)
            .where(
              and(
                eq(sent.webhookId, failed.webhookId),
                eq(sent.status, "sent"),
                gte(sent.createdAt, failed.createdAt),
              ),
            ),
        ),
      ),
    )
    .groupBy(failed.webhookId);
  return new Set(
    rows
      .filter((row) => Number(row.total) >= pauseAfterFailedNotices)
      .map((row) => row.webhookId),
  );
}
