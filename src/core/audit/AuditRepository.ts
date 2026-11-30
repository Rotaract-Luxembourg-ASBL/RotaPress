import "server-only";
import { auditEntry } from "@schema/club";
import type { DatabaseExecutor } from "../authorization/AuthorizationService";

/** Audit only stable identifiers and actions, never credentials or application contents. */
export class AuditRepository {
  async record(executor: DatabaseExecutor, entry: {
    organizationId: string;
    /** Null for a request nobody signed in to make, such as an owner recovery link. */
    actorUserId: string | null;
    action: string;
    targetId?: string;
  }): Promise<void> {
    await executor.insert(auditEntry).values(entry);
  }
}
