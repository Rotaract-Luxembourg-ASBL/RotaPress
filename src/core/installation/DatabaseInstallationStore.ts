import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { Database, DatabaseTransaction } from "@engine";
import {
  auditEntry,
  installation,
  membership,
  organization,
} from "@schema/club";
import { emailConnection } from "@schema/email";
import type { CredentialCipher } from "@/infrastructure/security/CredentialCipher";
import { emailSecretScope } from "../../../scripts/release/credential_envelope.mjs";
import type {
  InstallationSession,
  InstallationState,
  InstallationStore,
} from "./installation_store";

const stateColumns = {
  claimHash: installation.claimHash,
  nominatedEmail: installation.nominatedEmail,
  claimExpiresAt: installation.claimExpiresAt,
  completedAt: installation.completedAt,
};

/**
 * Persistence for protected owner setup on the build's database engine. The
 * organization identifier is generated before the insert (MariaDB has no
 * RETURNING). `FOR UPDATE` reads the latest committed singleton row on both
 * engines, so a racing contender waits and then observes the consumed claim.
 */
export class DatabaseInstallationStore
  implements InstallationStore<DatabaseTransaction>
{
  constructor(
    private readonly db: Database,
    /** Seals the installation's email account again for the new club. */
    private readonly cipher?: CredentialCipher,
  ) {}

  async readState(): Promise<InstallationState | null> {
    const [state] = await this.db
      .select(stateColumns)
      .from(installation)
      .where(eq(installation.id, 1));
    return state ?? null;
  }

  transaction<T>(
    work: (session: InstallationSession<DatabaseTransaction>) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction((tx) => work(this.session(tx)));
  }

  private session(
    tx: DatabaseTransaction,
  ): InstallationSession<DatabaseTransaction> {
    return {
      tx,
      lockState: async () => {
        const [state] = await tx
          .select(stateColumns)
          .from(installation)
          .where(eq(installation.id, 1))
          .for("update");
        return state ?? null;
      },
      createOrganization: async (identity) => {
        const id = randomUUID();
        await tx.insert(organization).values({ id, ...identity });
        return id;
      },
      addApprovedOwner: async (organizationId, userId) => {
        await tx.insert(membership).values({
          organizationId,
          userId,
          role: "owner",
          status: "approved",
        });
      },
      markCompleted: async (organizationId) => {
        await tx
          .update(installation)
          .set({
            organizationId,
            completedAt: new Date(),
            claimHash: null,
            claimExpiresAt: null,
          })
          .where(eq(installation.id, 1));
        // The email account saved during installation joins the new club, still in
        // use; its password or key is sealed again for the club's scope.
        const pending = await tx
          .select()
          .from(emailConnection)
          .where(isNull(emailConnection.organizationId))
          .for("update");
        for (const row of pending) {
          if (!this.cipher) throw new Error("EMAIL_ACCOUNT_KEY_REQUIRED");
          const secret = this.cipher.seal(
            this.cipher.open(row.secret, emailSecretScope(null, row.id)),
            emailSecretScope(organizationId, row.id),
          );
          await tx
            .update(emailConnection)
            .set({ organizationId, secret, version: row.version + 1 })
            .where(eq(emailConnection.id, row.id));
        }
      },
      replaceClaim: async (claimHash, expiresAt) => {
        // UPDATE only: the restricted account can neither create nor remove the row.
        await tx
          .update(installation)
          .set({ claimHash, claimExpiresAt: expiresAt })
          .where(and(eq(installation.id, 1), isNull(installation.completedAt)));
      },
      recordAudit: async (entry) => {
        await tx.insert(auditEntry).values(entry);
      },
    };
  }
}
