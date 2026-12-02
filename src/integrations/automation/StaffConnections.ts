import "server-only";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  max,
  ne,
  or,
  isNull,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { jsonDocument, jsonFromText, jsonText } from "@engine";
import { apikey, user } from "@schema/auth";
import { auditEntry } from "@schema/club";
import { oauthClient, oauthConsent } from "@schema/oauth";
import type {
  AuthorizationService,
  TrustedActor,
} from "@/core/authorization/AuthorizationService";
import { AuditRepository } from "@/core/audit/AuditRepository";
import { DomainError } from "@/core/DomainError";
import type { Database } from "@/infrastructure/database/client";
import { automationTransport } from "./availability_schemas";
import { automationScopeSchema, type AutomationScope } from "./scopes";
import { withOAuthGrantLock } from "./oauth/grant_lock";
import { replaceOAuthPermissions } from "./oauth/permission_store";
import { oauthClientMetadata } from "./oauth/policy";

export const staffConnectionsInput = z.strictObject({
  transport: automationTransport,
});
export const staffRevocationInput = z.strictObject({
  kind: z.enum(["key", "app"]),
  id: z.string().min(1).max(200),
  confirmed: z.literal(true),
});

export type StaffConnection = {
  kind: "key" | "app";
  id: string;
  name: string;
  holder: { name: string; email: string };
  scopes: AutomationScope[];
  createdAt: string | null;
  /** Access keys end by themselves; an AI app stays until it is revoked. */
  expiresAt: string | null;
  /** Whether an AI app currently holds an approval. Always true for a key. */
  connected: boolean;
  lastUsedAt: string | null;
};

const listed = 200;
const scopes = (value: unknown): AutomationScope[] =>
  (Array.isArray(value) ? value : []).filter(
    (scope): scope is AutomationScope =>
      automationScopeSchema.safeParse(scope).success,
  );

/**
 * What an owner sees of other people's access. A key or an AI-app connection
 * acts for the person who made it, so until now only that person could end it.
 * Owners can see every colleague's working connections and revoke any of them.
 */
export class StaffConnections {
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
  ) {}

  async list(
    actor: TrustedActor,
    input: unknown,
  ): Promise<{ connections: StaffConnection[] }> {
    const access = await this.authorization.require(actor, "ownership.manage");
    const { transport } = staffConnectionsInput.parse(input);
    const keyMetadata = jsonFromText(apikey.metadata);
    const keys = await this.db
      .select({
        id: apikey.id,
        name: apikey.name,
        permissions: apikey.permissions,
        createdAt: apikey.createdAt,
        expiresAt: apikey.expiresAt,
        lastRequest: apikey.lastRequest,
        holderName: user.name,
        holderEmail: user.email,
      })
      .from(apikey)
      .innerJoin(user, eq(user.id, apikey.referenceId))
      .where(
        and(
          this.clubKey(access.organizationId),
          ne(apikey.referenceId, actor.userId),
          eq(apikey.enabled, true),
          gt(apikey.expiresAt, new Date()),
          sql`coalesce(${jsonText(keyMetadata, "transport")}, 'rest') = ${transport}`,
        ),
      )
      .orderBy(desc(apikey.createdAt), desc(apikey.id))
      .limit(listed);
    const connections: StaffConnection[] = keys.map((key) => {
      let permissions: unknown = null;
      try {
        permissions = JSON.parse(key.permissions ?? "null") as unknown;
      } catch {
        /* An unreadable grant is still listed, so it can be revoked. */
      }
      return {
        kind: "key",
        id: key.id,
        name: key.name || "Access key",
        holder: { name: key.holderName, email: key.holderEmail },
        scopes: scopes(
          (permissions as { automation?: unknown } | null)?.automation,
        ),
        createdAt: key.createdAt.toISOString(),
        expiresAt: key.expiresAt?.toISOString() ?? null,
        connected: true,
        lastUsedAt: key.lastRequest?.toISOString() ?? null,
      };
    });
    if (transport !== "mcp") return { connections };
    const apps = await this.db
      .select({
        clientId: oauthClient.clientId,
        name: oauthClient.name,
        scopes: oauthClient.scopes,
        createdAt: oauthClient.createdAt,
        holderName: user.name,
        holderEmail: user.email,
      })
      .from(oauthClient)
      .innerJoin(user, eq(user.id, oauthClient.userId))
      .where(
        and(
          this.clubApp(access.organizationId),
          ne(oauthClient.userId, actor.userId),
          or(eq(oauthClient.disabled, false), isNull(oauthClient.disabled)),
        ),
      )
      .orderBy(desc(oauthClient.createdAt), desc(oauthClient.clientId))
      .limit(listed);
    const ids = apps.map((app) => app.clientId);
    const approvals = ids.length
      ? await this.db
          .select({ clientId: oauthConsent.clientId })
          .from(oauthConsent)
          .where(inArray(oauthConsent.clientId, ids))
      : [];
    const used = ids.length
      ? await this.db
          .select({
            targetId: auditEntry.targetId,
            at: max(auditEntry.createdAt),
          })
          .from(auditEntry)
          .where(
            and(
              eq(auditEntry.organizationId, access.organizationId),
              inArray(
                auditEntry.targetId,
                ids.map((id) => `oauth:${id}`),
              ),
            ),
          )
          .groupBy(auditEntry.targetId)
      : [];
    for (const app of apps) {
      const last = used.find((row) => row.targetId === `oauth:${app.clientId}`);
      connections.push({
        kind: "app",
        id: app.clientId,
        name: app.name || "AI app",
        holder: { name: app.holderName, email: app.holderEmail },
        scopes: scopes(app.scopes),
        createdAt: app.createdAt?.toISOString() ?? null,
        expiresAt: null,
        connected: approvals.some((row) => row.clientId === app.clientId),
        lastUsedAt:
          last?.at instanceof Date ? last.at.toISOString() : (last?.at ?? null),
      });
    }
    return { connections };
  }

  /** End another person's key or AI-app access now. The owner's own also work. */
  async revoke(actor: TrustedActor, input: unknown) {
    const access = await this.authorization.require(actor, "ownership.manage");
    this.authorization.requireRecent(actor);
    const { kind, id } = staffRevocationInput.parse(input);
    if (kind === "key") {
      await this.db.transaction(async (tx) => {
        const [key] = await tx
          .select({ id: apikey.id })
          .from(apikey)
          .where(and(eq(apikey.id, id), this.clubKey(access.organizationId)));
        if (!key) throw this.unavailable();
        await tx.delete(apikey).where(eq(apikey.id, key.id));
        await new AuditRepository().record(tx, {
          organizationId: access.organizationId,
          actorUserId: actor.userId,
          action: "automation.connection.revoked_by_owner",
          targetId: key.id,
        });
      });
      return { revoked: true };
    }
    return withOAuthGrantLock(this.db, id, async (tx) => {
      const [client] = await this.db
        .select({ scopes: oauthClient.scopes, metadata: oauthClient.metadata })
        .from(oauthClient)
        .where(
          and(
            eq(oauthClient.clientId, id),
            this.clubApp(access.organizationId),
          ),
        );
      const metadata = oauthClientMetadata.safeParse(client?.metadata);
      if (!client || !metadata.success) throw this.unavailable();
      // The registration stays, so its holder can approve it again; every
      // token, code and approval it held ends in the same transaction.
      await replaceOAuthPermissions(id, client.scopes ?? [], metadata.data, tx);
      await new AuditRepository().record(tx, {
        organizationId: access.organizationId,
        actorUserId: actor.userId,
        action: "automation.oauth.revoked_by_owner",
        targetId: id,
      });
      return { revoked: true };
    });
  }

  private clubKey(organizationId: string) {
    const metadata = jsonFromText(apikey.metadata);
    return and(
      eq(apikey.configId, "default"),
      sql`${jsonText(metadata, "purpose")} = 'rotapress-automation-v1'`,
      sql`${jsonText(metadata, "organizationId")} = ${organizationId}`,
    );
  }

  private clubApp(organizationId: string) {
    const metadata = jsonDocument(oauthClient.metadata);
    return and(
      sql`${jsonText(metadata, "purpose")} = 'rotapress-oauth-v1'`,
      sql`${jsonText(metadata, "organizationId")} = ${organizationId}`,
      // An app's request nobody approved yet (oauth/app_connections.ts).
      sql`${jsonText(metadata, "pending")} is null`,
    );
  }

  private unavailable() {
    return new DomainError(
      "AUTOMATION_CONNECTION_UNAVAILABLE",
      "This connection is no longer available.",
      404,
    );
  }
}
