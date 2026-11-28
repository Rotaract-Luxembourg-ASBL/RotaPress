import "server-only";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  auditEntry,
  installation,
  membership,
  organization,
} from "../../../db/mariadb/schema/club";
import type {
  MariaDbDatabase,
  MariaDbTransaction,
} from "../../infrastructure/database/mariadb/client";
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
 * MariaDB persistence for protected owner setup. MariaDB has no RETURNING, so the
 * organization identifier is generated before the insert. `FOR UPDATE` reads the
 * latest committed singleton row under InnoDB, so a racing contender waits and
 * then observes the consumed claim, as on PostgreSQL.
 */
export class MariaDbInstallationStore
  implements InstallationStore<MariaDbTransaction>
{
  constructor(private readonly db: MariaDbDatabase) {}

  async readState(): Promise<InstallationState | null> {
    const [state] = await this.db
      .select(stateColumns)
      .from(installation)
      .where(eq(installation.id, 1));
    return state ?? null;
  }

  transaction<T>(
    work: (session: InstallationSession<MariaDbTransaction>) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction((tx) => work(this.session(tx)));
  }

  private session(
    tx: MariaDbTransaction,
  ): InstallationSession<MariaDbTransaction> {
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
      },
      recordAudit: async (entry) => {
        await tx.insert(auditEntry).values(entry);
      },
    };
  }
}
