import "server-only";
import { withTransactionLock } from "@engine";
import type { Database } from "@/infrastructure/database/client";
import type { Transaction } from "@/core/authorization/AuthorizationService";
import { config } from "@/core/config";
import { DomainError } from "@/core/DomainError";

/** Reserve one pooled connection while provider writes use another. Never hold
 * row locks across provider calls; try-locks avoid exhausting the connection pool. */
export function withOAuthGrantLock<T>(
  db: Database,
  work: (tx: Transaction) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    const locked = await withTransactionLock(
      tx,
      `oauth-consent:${config.APP_URL}`,
      false,
      () => work(tx),
    );
    if (!locked.acquired)
      throw new DomainError(
        "OAUTH_CONSENT_BUSY",
        "Another connection change is being saved. Try again.",
        409,
      );
    return locked.value;
  });
}
