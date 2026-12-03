import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { upsert, type Database } from "@engine";
import { apikey, rateLimit, user } from "@schema/auth";
import { auditEntry, membership } from "@schema/club";
import { oauthConsent } from "@schema/oauth";
import type { RenewalContext } from "./oauth-renewal-cases";
import { removeOAuthConnection } from "./oauth-test-cleanup";
import { testEngine } from "../support/database";

/*
 * The audit's follow-ups for AI-app and key access, against real Better Auth
 * storage and the suite's real session:
 * - a public client id must not let anyone hold that client at 429 or 409;
 * - a key or AI-app connection follows its holder's current role;
 * - an owner can end any colleague's key or AI-app connection;
 * - a sign-in that outlasts the signed request continues inside ten minutes.
 */

const limiterKey = (scope: string, identity: string) =>
  `app:${scope}:${createHash("sha256").update(identity).digest("hex")}`;

async function counted(migrator: Database, scope: string, identity: string) {
  const [row] = await migrator
    .select({ count: rateLimit.count })
    .from(rateLimit)
    .where(eq(rateLimit.key, limiterKey(scope, identity)));
  return row?.count ?? 0;
}

async function fill(
  migrator: Database,
  scope: string,
  identity: string,
  count: number,
) {
  const key = limiterKey(scope, identity);
  const lastRequest = Date.now();
  await upsert(
    migrator,
    rateLimit,
    { id: key, key, count, lastRequest },
    { target: rateLimit.key, set: { count, lastRequest } },
  );
}

type Tokens = { access_token: string; refresh_token: string };
const invented = (prefix: string) =>
  `${prefix}${randomBytes(24).toString("base64url")}`;

export function oauthAbuseChecks(context: () => RenewalContext) {
  const setRole = async (role: "owner" | "administrator" | "editor") => {
    const { migrator, actor } = context();
    await migrator
      .update(membership)
      .set({ role })
      .where(eq(membership.userId, actor.userId));
  };

  /** Authorize and exchange a code for one registered client. */
  async function connect(
    client: { clientId: string; clientSecret?: string },
    callback: string,
  ) {
    const { authorize, exchange, resource } = context();
    const flow = await authorize(client.clientId, callback);
    const response = await exchange({
      grant_type: "authorization_code",
      client_id: client.clientId,
      ...(client.clientSecret ? { client_secret: client.clientSecret } : {}),
      redirect_uri: callback,
      resource,
      code: flow.code,
      code_verifier: flow.verifier,
    });
    expect(response.status).toBe(200);
    return (await response.json()) as Tokens;
  }

  describe("C14 a client id alone neither counts against nor locks its client", () => {
    it("lets anonymous requests naming a client neither exhaust its allowance nor hold its lock", async () => {
      const { migrator, connections, actor, headers, origin, protocol } =
        context();
      const { exchange, resource } = context();
      const callback = `${origin}/synthetic-abuse-callback`;
      const [client, neighbour] = await Promise.all(
        ["Synthetic targeted app", "Synthetic neighbour app"].map((name) =>
          connections.create(actor, headers, {
            name,
            redirectUris: [callback],
            scopes: ["website:read"],
            sourceOrigins: [],
          }),
        ),
      );
      const renewal = (
        target: { clientId: string; clientSecret?: string },
        refreshToken: string,
        secret = target.clientSecret!,
      ) =>
        exchange({
          grant_type: "refresh_token",
          client_id: target.clientId,
          client_secret: secret,
          refresh_token: refreshToken,
        });
      const anonymousAuthorization = (clientId: string) =>
        protocol(
          new Request(
            `${origin}/api/auth/oauth2/authorize?${new URLSearchParams({
              client_id: clientId,
              redirect_uri: callback,
              resource,
              response_type: "code",
              state: invented(""),
              code_challenge_method: "S256",
              code_challenge: randomBytes(32).toString("base64url"),
            })}`,
          ),
        );
      const revocation = (clientId: string, secret: string, token: string) =>
        protocol(
          new Request(`${origin}/api/auth/oauth2/revoke`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: clientId,
              client_secret: secret,
              token,
            }).toString(),
          }),
        );
      const steps = ["authorize", "token", "revoke"] as const;
      const usage = async () =>
        Promise.all(
          steps.map((step) =>
            counted(migrator, `oauth-client:${step}`, client.clientId),
          ),
        );
      try {
        let tokens = await connect(client, callback);
        let neighbourTokens = await connect(neighbour, callback);
        const before = await usage();
        // Anyone who has seen an authorization link knows the client id.
        for (let index = 0; index < 45; index += 1) {
          const refused = await renewal(
            client,
            invented("rpr_"),
            invented("guess-"),
          );
          expect(refused.ok).toBe(false);
          expect([409, 429]).not.toContain(refused.status);
          const signIn = await anonymousAuthorization(client.clientId);
          expect(signIn.status).toBe(302);
          expect(signIn.headers.get("location")).toContain(
            "/api/automation/oauth/sign-in?",
          );
          const revoked = await revocation(
            client.clientId,
            invented("guess-"),
            invented("rpo_"),
          );
          expect([409, 429]).not.toContain(revoked.status);
        }
        // None of it was counted for the client, and no shared bucket filled.
        expect(await usage()).toEqual(before);
        expect(
          await migrator
            .select({ key: rateLimit.key })
            .from(rateLimit)
            .where(like(rateLimit.key, "%/oauth2/%")),
        ).toEqual([]);
        const renewed = await renewal(client, tokens.refresh_token);
        expect(renewed.status).toBe(200);
        tokens = (await renewed.json()) as Tokens;
        expect((await usage())[1]).toBe(before[1]! + 1);

        // While this client's grants are being changed, only requests that
        // authenticate as it wait for its lock.
        const { withOAuthGrantLock } =
          await import("../../src/integrations/automation/oauth/grant_lock");
        const { db } = await import("../../src/infrastructure/database/client");
        await withOAuthGrantLock(db, client.clientId, async () => {
          const unproven = await renewal(
            client,
            invented("rpr_"),
            invented("guess-"),
          );
          expect([409, 429]).not.toContain(unproven.status);
          expect((await anonymousAuthorization(client.clientId)).status).toBe(
            302,
          );
          const waiting = await renewal(client, tokens.refresh_token);
          expect(waiting.status).toBe(409);
          expect(await waiting.json()).toMatchObject({
            error: "temporarily_unavailable",
          });
          const other = await renewal(neighbour, neighbourTokens.refresh_token);
          // MariaDB hashes lock names into 1024 slots, so two clients can
          // share one once in a thousand runs; PostgreSQL locks never collide.
          if (testEngine !== "mariadb" || other.status !== 409) {
            expect(other.status).toBe(200);
            neighbourTokens = (await other.json()) as Tokens;
          }
        });
        // The refused renewal did not use up the refresh token.
        const afterwards = await renewal(client, tokens.refresh_token);
        expect(afterwards.status).toBe(200);
        tokens = (await afterwards.json()) as Tokens;

        // The client's own allowance is its own: full for it, open to others,
        // and a caller who cannot prove it is the client is not told about it.
        await fill(migrator, "oauth-client:token", client.clientId, 20);
        const limited = await renewal(client, tokens.refresh_token);
        expect(limited.status).toBe(429);
        expect(await limited.json()).toMatchObject({
          error: "temporarily_unavailable",
        });
        expect(
          (await renewal(client, invented("rpr_"), invented("guess-"))).status,
        ).not.toBe(429);
        expect(
          (await renewal(neighbour, neighbourTokens.refresh_token)).status,
        ).toBe(200);
      } finally {
        for (const item of [client, neighbour])
          await removeOAuthConnection(
            connections,
            actor,
            headers,
            item.clientId,
          );
      }
    });

    it("authenticates a public client by a grant it was issued, without spending the grant", async () => {
      const { migrator, connections, actor, headers, origin, protocol } =
        context();
      const { authorize, exchange, resource } = context();
      const callback = `${origin}/synthetic-public-abuse-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic public app",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
        authentication: "none",
      });
      const { withOAuthGrantLock } =
        await import("../../src/integrations/automation/oauth/grant_lock");
      const { db } = await import("../../src/infrastructure/database/client");
      const redeem = (code: string, verifier: string) =>
        exchange({
          grant_type: "authorization_code",
          client_id: client.clientId,
          redirect_uri: callback,
          resource,
          code,
          code_verifier: verifier,
        });
      const renew = (refreshToken: string) =>
        exchange({
          grant_type: "refresh_token",
          client_id: client.clientId,
          refresh_token: refreshToken,
        });
      try {
        const flow = await authorize(client.clientId, callback);
        await withOAuthGrantLock(db, client.clientId, async () => {
          // A guessed code or token proves nothing: answered without the lock.
          expect((await redeem(invented(""), flow.verifier)).status).not.toBe(
            409,
          );
          expect((await renew(invented("rpr_"))).status).not.toBe(409);
          // The real code proves the caller is the client, so it waits.
          expect((await redeem(flow.code, flow.verifier)).status).toBe(409);
        });
        expect(
          await counted(migrator, "oauth-client:token", client.clientId),
        ).toBe(1);
        // Checking the code did not consume it.
        const issued = await redeem(flow.code, flow.verifier);
        expect(issued.status).toBe(200);
        const tokens = (await issued.json()) as Tokens;
        await withOAuthGrantLock(db, client.clientId, async () => {
          expect((await renew(tokens.refresh_token)).status).toBe(409);
        });
        const renewed = await renew(tokens.refresh_token);
        expect(renewed.status).toBe(200);
        const current = (await renewed.json()) as Tokens;
        expect(
          await counted(migrator, "oauth-client:token", client.clientId),
        ).toBe(4);
        // Revoking with its own access token is the client's request too.
        const revoked = await protocol(
          new Request(`${origin}/api/auth/oauth2/revoke`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: client.clientId,
              token: current.access_token,
            }).toString(),
          }),
        );
        expect(revoked.status).toBe(200);
        expect(
          await counted(migrator, "oauth-client:revoke", client.clientId),
        ).toBe(1);
      } finally {
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
      }
    });
  });

  describe("C14 connections follow their holder's current role", () => {
    it("ends keys and AI-app access as soon as the holder may no longer hold them", async () => {
      const { connections, access, actor, headers, origin } = context();
      const { automationAccess } =
        await import("../../src/composition/automation");
      const callback = `${origin}/synthetic-demotion-callback`;
      const key = await automationAccess.create(actor, {
        name: "Synthetic demotion key",
        transport: "rest",
        scopes: ["website:read", "access:ownership"],
      });
      const client = await connections.create(actor, headers, {
        name: "Synthetic demotion app",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
      });
      const withKey = () =>
        automationAccess.authenticate(
          new Request(`${origin}/api/v1/capabilities`, {
            headers: { authorization: `Bearer ${key.key}` },
          }),
          { transport: "rest" },
        );
      try {
        const tokens = await connect(client, callback);
        expect((await withKey()).scopes).toEqual([
          "website:read",
          "access:ownership",
        ]);
        // Owner made administrator: the key works, without the owner-only action.
        await setRole("administrator");
        expect((await withKey()).scopes).toEqual(["website:read"]);
        expect((await access.authenticate(tokens.access_token)).scopes).toEqual(
          ["website:read"],
        );
        // Administrator made editor: still staff, but no longer allowed to hold
        // a connection, so neither credential works for its remaining hours.
        await setRole("editor");
        await expect(withKey()).rejects.toMatchObject({
          code: "ACCESS_DENIED",
        });
        await expect(
          access.authenticate(tokens.access_token),
        ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      } finally {
        await setRole("owner");
        await automationAccess.revoke(actor, headers, key.id);
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
      }
    });

    it("lets an owner, and only an owner, see and revoke a colleague's key and AI-app connection", async () => {
      const { migrator, connections, access, actor, headers, origin } =
        context();
      const { automationAccess, staffConnections } =
        await import("../../src/composition/automation");
      const callback = `${origin}/synthetic-oversight-callback`;
      const [{ organizationId }] = await migrator
        .select({ organizationId: membership.organizationId })
        .from(membership)
        .where(eq(membership.userId, actor.userId));
      // The suite's signed-in person becomes the colleague (an administrator);
      // a second person holds the owner role.
      const ownerId = randomUUID();
      await migrator.insert(user).values({
        id: ownerId,
        name: "Synthetic owner",
        email: `${ownerId}@example.test`,
        emailVerified: true,
      });
      await migrator.insert(membership).values({
        organizationId: organizationId!,
        userId: ownerId,
        role: "owner",
        status: "approved",
      });
      const owner = {
        ...actor,
        userId: ownerId,
        email: `${ownerId}@example.test`,
      };
      const key = await automationAccess.create(actor, {
        name: "Synthetic colleague key",
        transport: "mcp",
        scopes: ["website:read"],
      });
      const client = await connections.create(actor, headers, {
        name: "Synthetic colleague app",
        redirectUris: [callback],
        scopes: ["website:read", "website:write"],
        sourceOrigins: [],
      });
      const withKey = () =>
        automationAccess.authenticate(
          new Request(`${origin}/api/mcp`, {
            headers: { authorization: `Bearer ${key.key}` },
          }),
          { transport: "mcp" },
        );
      try {
        const tokens = await connect(client, callback);
        await setRole("administrator");
        expect((await withKey()).keyId).toBe(key.id);
        // An administrator manages their own connections, not other people's.
        await expect(
          staffConnections.list(actor, { transport: "mcp" }),
        ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
        await expect(
          staffConnections.revoke(actor, {
            kind: "key",
            id: key.id,
            confirmed: true,
          }),
        ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
        const { connections: seen } = await staffConnections.list(owner, {
          transport: "mcp",
        });
        expect(seen).toEqual([
          expect.objectContaining({
            kind: "key",
            id: key.id,
            name: "Synthetic colleague key",
            holder: { name: expect.any(String), email: actor.email },
            scopes: ["website:read"],
            connected: true,
          }),
          expect.objectContaining({
            kind: "app",
            id: client.clientId,
            name: "Synthetic colleague app",
            holder: { name: expect.any(String), email: actor.email },
            scopes: ["website:read", "website:write"],
            connected: true,
            expiresAt: null,
          }),
        ]);
        // Nothing that could be used as a credential is listed.
        const listed = JSON.stringify(seen);
        for (const secret of [
          key.key,
          client.clientSecret!,
          tokens.access_token,
          tokens.refresh_token,
        ])
          expect(listed.includes(secret)).toBe(false);
        // The other integration's list holds only its own keys.
        expect(
          (await staffConnections.list(owner, { transport: "rest" }))
            .connections,
        ).toEqual([]);
        // A sensitive change: it needs the owner's recent sign-in and a confirmation.
        await expect(
          staffConnections.revoke(
            { ...owner, authenticatedAt: new Date(Date.now() - 13 * 3600_000) },
            { kind: "key", id: key.id, confirmed: true },
          ),
        ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
        await expect(
          staffConnections.revoke(owner, { kind: "key", id: key.id }),
        ).rejects.toBeDefined();
        expect((await withKey()).keyId).toBe(key.id);

        expect(
          await staffConnections.revoke(owner, {
            kind: "key",
            id: key.id,
            confirmed: true,
          }),
        ).toEqual({ revoked: true });
        await expect(withKey()).rejects.toMatchObject({ status: 401 });
        expect(
          await staffConnections.revoke(owner, {
            kind: "app",
            id: client.clientId,
            confirmed: true,
          }),
        ).toEqual({ revoked: true });
        await expect(
          access.authenticate(tokens.access_token),
        ).rejects.toMatchObject({ status: 401 });
        const { exchange } = context();
        const renewal = await exchange({
          grant_type: "refresh_token",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          refresh_token: tokens.refresh_token,
        });
        expect(renewal.ok).toBe(false);
        expect(
          await migrator
            .select({ id: oauthConsent.id })
            .from(oauthConsent)
            .where(eq(oauthConsent.clientId, client.clientId)),
        ).toEqual([]);
        // The registration is kept: its holder may approve it again.
        expect(
          (await staffConnections.list(owner, { transport: "mcp" }))
            .connections,
        ).toEqual([
          expect.objectContaining({ id: client.clientId, connected: false }),
        ]);
        const audited = await migrator
          .select({ action: auditEntry.action, targetId: auditEntry.targetId })
          .from(auditEntry)
          .where(
            and(
              eq(auditEntry.actorUserId, ownerId),
              like(auditEntry.action, "automation.%revoked_by_owner"),
            ),
          );
        expect(audited).toEqual(
          expect.arrayContaining([
            {
              action: "automation.connection.revoked_by_owner",
              targetId: key.id,
            },
            {
              action: "automation.oauth.revoked_by_owner",
              targetId: client.clientId,
            },
          ]),
        );
        // Gone means gone, also for a made-up id or another club's metadata.
        for (const kind of ["key", "app"] as const)
          await expect(
            staffConnections.revoke(owner, {
              kind,
              id: kind === "key" ? key.id : `missing-${randomUUID()}`,
              confirmed: true,
            }),
          ).rejects.toMatchObject({ status: 404 });

        // The address behind the page: signed-in owners only, same origin only.
        const route =
          await import("../../src/app/api/admin/integrations/automation/staff/route");
        const address = `${origin}/api/admin/integrations/automation/staff`;
        const remove = (signedIn: boolean, from = origin) =>
          route.DELETE(
            new Request(address, {
              method: "DELETE",
              headers: {
                ...(signedIn ? Object.fromEntries(headers) : {}),
                origin: from,
                "content-type": "application/json",
              },
              body: JSON.stringify({
                kind: "app",
                id: client.clientId,
                confirmed: true,
              }),
            }),
          );
        expect((await remove(false)).status).toBe(401);
        expect((await remove(true, "https://evil.example")).status).toBe(403);
        // Signed in, but an administrator.
        expect((await remove(true)).status).toBe(403);
        expect(
          (
            await route.GET(
              new Request(`${address}?transport=mcp`, { headers }),
            )
          ).status,
        ).toBe(403);
        await setRole("owner");
        expect(
          (
            await route.GET(
              new Request(`${address}?transport=mcp`, { headers }),
            )
          ).status,
        ).toBe(200);
        expect((await remove(true)).status).toBe(200);
      } finally {
        await setRole("owner");
        await migrator.delete(apikey).where(eq(apikey.id, key.id));
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
        await migrator
          .delete(auditEntry)
          .where(eq(auditEntry.actorUserId, ownerId));
        await migrator.delete(membership).where(eq(membership.userId, ownerId));
        await migrator.delete(user).where(eq(user.id, ownerId));
      }
    });
  });

  describe("C14 a sign-in that outlasts the signed request", () => {
    it("continues inside ten minutes and still ends after them", async () => {
      const { connections, actor, headers, origin, protocol } = context();
      const { authorize, exchange, resource } = context();
      const { oauthHandoffSeconds, restartExpiredOAuthRequest } =
        await import("../../src/integrations/automation/oauth/handoff");
      const callback = `${origin}/synthetic-slow-sign-in-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic slow sign-in",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
      });
      try {
        const flow = await authorize(client.clientId, callback);
        const started = Date.now();
        const signed = new URLSearchParams(flow.signed);
        // Still valid: nothing to restart.
        expect(restartExpiredOAuthRequest(flow.signed)).toBeNull();
        const restart = restartExpiredOAuthRequest(
          flow.signed,
          started + 121_000,
        );
        expect(restart).toMatch(/^\/api\/auth\/oauth2\/authorize\?/);
        const restarted = new URL(restart!, origin).searchParams;
        // Only what the app sent is carried; the signed continuation is not.
        for (const key of ["sig", "exp", "ba_iat", "ba_param", "ba_pl"])
          expect(restarted.has(key)).toBe(false);
        for (const key of [
          "client_id",
          "redirect_uri",
          "state",
          "code_challenge",
          "resource",
        ])
          expect(restarted.get(key)).toBe(signed.get(key));
        expect(restarted.get("code_challenge_method")).toBe("S256");
        // The window is the cookie's, and it ends.
        expect(oauthHandoffSeconds).toBe(600);
        expect(
          restartExpiredOAuthRequest(flow.signed, started + 601_000),
        ).toBeNull();
        for (const query of [
          "",
          "client_id=unsigned",
          `${flow.signed}&client_id=second`,
          flow.signed.replace(/ba_iat=\d+/, "ba_iat=0"),
          flow.signed.replace(/ba_iat=\d+/, `ba_iat=${started + 3_600_000}`),
        ])
          expect(
            restartExpiredOAuthRequest(query, started + 121_000),
          ).toBeNull();

        const signIn =
          await import("../../src/app/api/automation/oauth/sign-in/route");
        const handoff = () =>
          signIn.GET(
            new Request(
              `${origin}/api/automation/oauth/sign-in?${flow.signed}`,
            ),
          );
        const pending = await handoff();
        expect(pending.headers.get("set-cookie")).toContain("Max-Age=600");
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(started + 121_000);
        // Two minutes later the old address used to end in an error page.
        const resumed = await handoff();
        expect(resumed.status).toBe(307);
        expect(resumed.headers.get("location")).toBe(`${origin}${restart}`);
        // Approving a review left open that long asks for a reload, which restarts it.
        await expect(
          connections.consent(actor, headers, {
            oauth_query: flow.signed,
            expectedRevision: "initial",
            accept: true,
            scopes: ["website:read"],
          }),
        ).rejects.toMatchObject({ code: "OAUTH_REQUEST_EXPIRED", status: 409 });
        vi.setSystemTime(started + 601_000);
        expect((await handoff()).headers.get("location")).toBe(
          `${origin}/oauth/error?error=invalid_request`,
        );
        await expect(
          connections.consent(actor, headers, {
            oauth_query: flow.signed,
            expectedRevision: "initial",
            accept: true,
            scopes: ["website:read"],
          }),
        ).rejects.toMatchObject({ code: "OAUTH_REQUEST_INVALID", status: 400 });
        vi.useRealTimers();

        // The restarted request is an ordinary one: review, approve, exchange.
        const again = await protocol(
          new Request(`${origin}${restart}`, {
            headers: new Headers([...headers, ["accept", "text/html"]]),
          }),
        );
        expect(again.status).toBe(302);
        const review = new URL(again.headers.get("location")!, origin);
        expect(review.pathname).toBe("/oauth/consent");
        const details = await connections.details(
          actor,
          headers,
          review.searchParams.toString(),
        );
        const approved = await connections.consent(actor, headers, {
          oauth_query: review.searchParams.toString(),
          expectedRevision: details.permissionsRevision,
          accept: true,
          scopes: details.scopes,
        });
        const returned = new URL(approved.url).searchParams;
        expect(returned.get("state")).toBe(signed.get("state"));
        const issued = await exchange({
          grant_type: "authorization_code",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          redirect_uri: callback,
          resource,
          code: returned.get("code")!,
          code_verifier: flow.verifier,
        });
        expect(issued.status).toBe(200);
      } finally {
        vi.useRealTimers();
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
      }
    });
  });
}
