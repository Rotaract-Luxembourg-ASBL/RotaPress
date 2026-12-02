import "server-only";
import { and, eq } from "drizzle-orm";
import { oauthClient } from "@schema/oauth";
import { auth } from "@/core/auth/server";
import type {
  AuthorizationService,
  DatabaseExecutor,
  TrustedActor,
} from "@/core/authorization/AuthorizationService";
import { DomainError } from "@/core/DomainError";
import type { RequestLimiter } from "@/core/RequestLimiter";
import type { Database } from "@/infrastructure/database/client";
import {
  currentlyHeldScopes,
  scopeDefinitions,
  type AutomationScope,
} from "../scopes";
import type { AppIdentity } from "./app_identity";
import { withOAuthGrantLock } from "./grant_lock";
import { appForCallback } from "./known_apps";
import { oauthClientMetadata } from "./policy";

/** How long a request nobody approved is kept before it is removed. */
const abandonedAfter = 60 * 60 * 1000;
/** Unapproved requests one person can have open at once. */
const openRequests = 4;

/**
 * Connections for apps that name themselves (app_identity.ts). Such an app has
 * no client ID of its own on this installation. When a signed-in administrator
 * opens its request, they get a connection of their own for it: an ordinary
 * registered public client that belongs to them, so every existing rule
 * (owner only, role-backed grants, revoke, the owner's overview) applies
 * unchanged. The app keeps presenting its own ID; app_requests.ts maps it.
 *
 * The connection is created before the person has approved anything, because
 * the provider needs a client to ask about. Until the first approval it is
 * marked pending: not listed, not counted, and removed when the person
 * cancels, leaves, or opens more requests than `openRequests`.
 */
export class AppConnections {
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly limiter: RequestLimiter,
  ) {}

  /** The signed-in person's connection for this app, created when missing. */
  async forPerson(
    actor: TrustedActor,
    headers: Headers,
    identity: AppIdentity,
    redirectUri: string,
  ): Promise<string> {
    const access = await this.authorization.require(
      actor,
      "integrations.manage",
    );
    const mine = await this.owned(actor.userId, access.organizationId);
    const existing = mine.find(
      (client) =>
        client.metadata.app?.kind === identity.kind &&
        client.metadata.app.id === identity.id,
    );
    // Only recognised callbacks are ever registered, whatever else the app
    // lists: the provider itself then refuses any other address.
    const recognised = identity.redirectUris.filter((uri) =>
      appForCallback(uri),
    );
    if (existing) {
      // A published document can change its callbacks; follow it.
      if (
        recognised.length !== existing.redirectUris.length ||
        recognised.some((uri) => !existing.redirectUris.includes(uri))
      )
        await this.db
          .update(oauthClient)
          .set({ redirectUris: recognised, updatedAt: new Date() })
          .where(eq(oauthClient.clientId, existing.clientId));
      return existing.clientId;
    }
    await this.limiter.consume("oauth-app-connect", actor.userId, 20, 3600);
    const now = Date.now();
    const waiting = mine
      .filter((client) => client.metadata.pending)
      .sort(
        (a, b) =>
          Date.parse(b.metadata.pending!) - Date.parse(a.metadata.pending!),
      );
    for (const [index, client] of waiting.entries())
      if (
        index >= openRequests - 1 ||
        Date.parse(client.metadata.pending!) < now - abandonedAfter
      )
        await this.discard(client.clientId);
    if (mine.filter((client) => !client.metadata.pending).length >= 20)
      throw new DomainError(
        "OAUTH_CLIENT_LIMIT",
        "Remove an existing AI app connection before adding another.",
        409,
      );
    // Everything the person's role allows, so they choose at approval. Reading
    // other websites needs an approved list first; it is added in settings.
    const scopes = currentlyHeldScopes(
      (Object.keys(scopeDefinitions) as AutomationScope[]).filter(
        (scope) => scope !== "sources:read",
      ),
      access.capabilities,
    );
    if (!scopes.length)
      throw new DomainError(
        "OAUTH_CLIENT_UNAVAILABLE",
        "Your account cannot connect AI apps.",
        403,
      );
    const known = appForCallback(redirectUri);
    const result = await auth.api.adminCreateOAuthClient({
      headers,
      body: {
        // A vendor's app carries the vendor's name; a local one its own.
        client_name: known && !known.local ? known.label : identity.name,
        redirect_uris: recognised,
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        // Native covers both https callbacks and http ones on this computer.
        application_type: "native",
        scope: [...scopes, "offline_access"].join(" "),
        require_pkce: true,
        skip_consent: false,
        metadata: {
          purpose: "rotapress-oauth-v1",
          organizationId: access.organizationId,
          sourceOrigins: [],
          app: { kind: identity.kind, id: identity.id },
          pending: new Date(now).toISOString(),
        },
      },
    });
    return result.client_id;
  }

  /** The first approval makes the connection an ordinary, listed one. */
  async approved(clientId: string) {
    const client = await this.read(clientId);
    if (!client?.metadata.pending) return;
    const metadata = { ...client.metadata };
    delete metadata.pending;
    const { adapter } = await auth.$context;
    await adapter.update({
      model: "oauthClient",
      where: [{ field: "clientId", value: clientId }],
      update: { metadata, updatedAt: new Date() },
    });
  }

  /** Remove a request that was never approved. An approved connection stays. */
  async discard(clientId: string) {
    await withOAuthGrantLock(this.db, clientId, (tx) =>
      this.discardPending(tx, clientId),
    );
  }

  /** The same, for a caller that already holds this connection's lock. */
  async discardPending(executor: DatabaseExecutor, clientId: string) {
    const [row] = await executor
      .select({ metadata: oauthClient.metadata })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId));
    const metadata = oauthClientMetadata.safeParse(row?.metadata);
    if (metadata.success && metadata.data.pending)
      await executor
        .delete(oauthClient)
        .where(eq(oauthClient.clientId, clientId));
  }

  /**
   * The person's connection that holds a grant, when the app presenting it is
   * the one the connection was made for. Null for anything else.
   */
  async forGrant(clientId: string, identity: AppIdentity) {
    const client = await this.read(clientId);
    return client &&
      client.metadata.app?.kind === identity.kind &&
      client.metadata.app.id === identity.id
      ? client.clientId
      : null;
  }

  private async read(clientId: string) {
    const [row] = await this.db
      .select({
        clientId: oauthClient.clientId,
        disabled: oauthClient.disabled,
        metadata: oauthClient.metadata,
      })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId));
    const metadata = oauthClientMetadata.safeParse(row?.metadata);
    return row && row.disabled !== true && metadata.success
      ? { clientId: row.clientId, metadata: metadata.data }
      : null;
  }

  private async owned(userId: string, organizationId: string) {
    const rows = await this.db
      .select({
        clientId: oauthClient.clientId,
        redirectUris: oauthClient.redirectUris,
        disabled: oauthClient.disabled,
        metadata: oauthClient.metadata,
      })
      .from(oauthClient)
      .where(and(eq(oauthClient.userId, userId)));
    return rows.flatMap((row) => {
      const metadata = oauthClientMetadata.safeParse(row.metadata);
      return row.disabled !== true &&
        metadata.success &&
        metadata.data.organizationId === organizationId
        ? [
            {
              clientId: row.clientId,
              redirectUris: row.redirectUris ?? [],
              metadata: metadata.data,
            },
          ]
        : [];
    });
  }
}
