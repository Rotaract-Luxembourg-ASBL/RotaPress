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

/**
 * Serialize one person's new AI-app connections (app_connections.ts), so two
 * requests for the same app cannot each create one. Like the grant lock it is
 * only tried inside the database: a caller that finds it taken waits outside
 * any transaction, holding no connection, and tries again for a moment.
 */
export async function withOAuthPersonLock<T>(
  db: Database,
  userId: string,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 200));
    const locked = await db.transaction((tx) =>
      withTransactionLock(
        tx,
        `oauth-app-connect:${config.APP_URL}:${userId}`,
        false,
        () => work(tx),
      ),
    );
    if (locked.acquired) return locked.value;
  }
  throw new DomainError(
    "OAUTH_CONSENT_BUSY",
    "Another request to connect an AI app is being opened. Try again.",
    409,
  );
}
