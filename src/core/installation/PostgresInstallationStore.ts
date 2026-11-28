import "server-only";
import { eq } from "drizzle-orm";
import {
  installation,
  membership,
  organization,
} from "../../../db/schema/club";
import type { Database } from "../../infrastructure/database/client";
import { AuditRepository } from "../audit/AuditRepository";
import type { Transaction } from "../authorization/AuthorizationService";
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

/** PostgreSQL persistence for protected owner setup (the default engine). */
export class PostgresInstallationStore implements InstallationStore<Transaction> {
  private readonly audit = new AuditRepository();

  constructor(private readonly db: Database) {}

  async readState(): Promise<InstallationState | null> {
    const [state] = await this.db
      .select(stateColumns)
      .from(installation)
      .where(eq(installation.id, 1));
    return state ?? null;
  }

  transaction<T>(
    work: (session: InstallationSession<Transaction>) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction((tx) => work(this.session(tx)));
  }

  private session(tx: Transaction): InstallationSession<Transaction> {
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
        const [created] = await tx
          .insert(organization)
          .values(identity)
          .returning({ id: organization.id });
        if (!created)
          throw new Error("Organization insert did not return an identifier.");
        return created.id;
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
      recordAudit: (entry) => this.audit.record(tx, entry),
    };
  }
}
