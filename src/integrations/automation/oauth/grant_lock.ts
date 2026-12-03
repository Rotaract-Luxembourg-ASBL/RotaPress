import "server-only";
import { withTransactionLock } from "@engine";
import type { Database } from "@/infrastructure/database/client";
import type { Transaction } from "@/core/authorization/AuthorizationService";
import { config } from "@/core/config";
import { DomainError } from "@/core/DomainError";

/**
 * Serialize one client's grant changes: consent, permission edits, revocation,
 * code issuance and token exchange. The lock belongs to that client alone, so
 * another client's traffic never holds it, and callers take it only once the
 * request is known to come from the client or its signed-in owner: a request
 * that merely names a client id must not be able to make the real one wait.
 *
 * Reserve one pooled connection while provider writes use another. Never hold
 * row locks across provider calls; try-locks avoid exhausting the connection pool.
 */
export function withOAuthGrantLock<T>(
  db: Database,
  clientId: string,
  work: (tx: Transaction) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    const locked = await withTransactionLock(
      tx,
      `oauth-grant:${config.APP_URL}:${clientId}`,
      false,
      () => work(tx),
    );
    if (!locked.acquired)
      throw new DomainError(
        "OAUTH_CONSENT_BUSY",
        "Another change to this connection is being saved. Try again.",
        409,
      );
    return locked.value;
  });
}
