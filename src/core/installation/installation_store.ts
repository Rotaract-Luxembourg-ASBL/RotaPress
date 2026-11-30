import type { PublicOrganization } from "../organization/organization_schemas";

/*
 * Engine boundary for protected owner setup. The installation service keeps every
 * claim, identity and authorization rule; a store only performs the persistence
 * for one database engine. `Tx` lets same-engine collaborators (website setup)
 * join the installation transaction without knowing the engine.
 */

export type InstallationState = {
  claimHash: string | null;
  nominatedEmail: string;
  claimExpiresAt: Date | null;
  completedAt: Date | null;
};

export type InstallationAuditEntry = {
  organizationId: string;
  actorUserId: string;
  action: string;
  targetId?: string;
};

/** Operations inside one transaction that holds the singleton installation row lock. */
export type InstallationSession<Tx> = {
  readonly tx: Tx;
  lockState(): Promise<InstallationState | null>;
  createOrganization(identity: PublicOrganization): Promise<string>;
  addApprovedOwner(organizationId: string, userId: string): Promise<void>;
  markCompleted(organizationId: string): Promise<void>;
  /** A new setup claim for an open installation; the previous claim stops working. */
  replaceClaim(claimHash: string, expiresAt: Date): Promise<void>;
  recordAudit(entry: InstallationAuditEntry): Promise<void>;
};

export interface InstallationStore<Tx> {
  readState(): Promise<InstallationState | null>;
  transaction<T>(work: (session: InstallationSession<Tx>) => Promise<T>): Promise<T>;
}
