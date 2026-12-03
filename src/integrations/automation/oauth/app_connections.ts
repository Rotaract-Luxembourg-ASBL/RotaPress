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
import { withOAuthGrantLock, withOAuthPersonLock } from "./grant_lock";
import { appForCallback, vendorApps } from "./known_apps";
import { oauthClientMetadata } from "./policy";

/** How long a request nobody approved is kept before it is removed. */
const abandonedAfter = 60 * 60 * 1000;
/** Unapproved requests one person can have open at once. */
const openRequests = 4;

/**
 * What a connection is called in lists: the vendor's name when the app uses
 * a vendor's callbacks (one vendor only, app_identity.ts), otherwise the name
 * an app on the person's own computer gives itself. The review page names
 * each request by its own callback (OAuthConnections.details).
 */
function connectionName(identity: AppIdentity, recognised: readonly string[]) {
  const [vendor, ...others] = vendorApps(recognised);
  return vendor && !others.length ? vendor.label : identity.name;
}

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
  ): Promise<string> {
    const access = await this.authorization.require(
      actor,
      "integrations.manage",
    );
    // Only recognised callbacks are ever registered, whatever else the app
    // lists: the provider itself then refuses any other address.
    const recognised = identity.redirectUris.filter((uri) =>
      appForCallback(uri),
    );
    const existing = await this.made(
      this.db,
      actor.userId,
      access.organizationId,
      identity,
      recognised,
    );
    if (existing) return existing;
    await this.limiter.consume("oauth-app-connect", actor.userId, 20, 3600);
    const now = Date.now();
    // Each removal takes that connection's own lock, before the person's.
    const waiting = (
      await this.owned(this.db, actor.userId, access.organizationId)
    )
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
    // Two tabs or a repeated redirect find the first request's connection
    // instead of making a second one.
    return withOAuthPersonLock(this.db, actor.userId, async (tx) => {
      const made = await this.made(
        tx,
        actor.userId,
        access.organizationId,
        identity,
        recognised,
      );
      if (made) return made;
      const mine = await this.owned(tx, actor.userId, access.organizationId);
      if (mine.filter((client) => !client.metadata.pending).length >= 20)
        throw new DomainError(
          "OAUTH_CLIENT_LIMIT",
          "Remove an existing AI app connection before adding another.",
          409,
        );
      return this.create(headers, access.organizationId, identity, {
        name: connectionName(identity, recognised),
        recognised,
        scopes,
        pending: new Date(now).toISOString(),
      });
    });
  }

  /**
   * The person's connection for this app, kept in step with what the app now
   * declares: a published document can change its callbacks, and with them
   * the name.
   */
  private async made(
    executor: DatabaseExecutor,
    userId: string,
    organizationId: string,
    identity: AppIdentity,
    recognised: string[],
  ) {
    const existing = (await this.owned(executor, userId, organizationId)).find(
      (client) =>
        client.metadata.app?.kind === identity.kind &&
        client.metadata.app.id === identity.id,
    );
    if (!existing) return null;
    const name = connectionName(identity, recognised);
    if (
      existing.name !== name ||
      recognised.length !== existing.redirectUris.length ||
      recognised.some((uri) => !existing.redirectUris.includes(uri))
    )
      await executor
        .update(oauthClient)
        .set({ name, redirectUris: recognised, updatedAt: new Date() })
        .where(eq(oauthClient.clientId, existing.clientId));
    return existing.clientId;
  }

  private async create(
    headers: Headers,
    organizationId: string,
    identity: AppIdentity,
    connection: {
      name: string;
      recognised: string[];
      scopes: string[];
      pending: string;
    },
  ) {
    const { scopes } = connection;
    const result = await auth.api.adminCreateOAuthClient({
      headers,
      body: {
        client_name: connection.name,
        redirect_uris: connection.recognised,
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
          organizationId,
          sourceOrigins: [],
          app: { kind: identity.kind, id: identity.id },
          pending: connection.pending,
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

  private async owned(
    executor: DatabaseExecutor,
    userId: string,
    organizationId: string,
  ) {
    const rows = await executor
      .select({
        clientId: oauthClient.clientId,
        name: oauthClient.name,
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
              name: row.name,
              redirectUris: row.redirectUris ?? [],
              metadata: metadata.data,
            },
          ]
        : [];
    });
  }
}
