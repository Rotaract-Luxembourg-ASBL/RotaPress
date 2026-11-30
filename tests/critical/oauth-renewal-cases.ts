import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { affectedRows, type Database } from "@engine";
import { session as sessionTable } from "@schema/auth";
import { oauthConsent, oauthRefreshToken } from "@schema/oauth";
import { describe, expect, it, vi } from "vitest";
import { removeOAuthConnection } from "./oauth-test-cleanup";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import type { OAuthAccess } from "../../src/integrations/automation/oauth/OAuthAccess";
import type { OAuthConnections } from "../../src/integrations/automation/oauth/OAuthConnections";

export type RenewalContext = {
  migrator: Database;
  connections: OAuthConnections;
  access: OAuthAccess;
  actor: TrustedActor;
  headers: Headers;
  origin: string;
  resource: string;
  protocol: (request: Request) => Promise<Response>;
  authorize: (
    clientId: string,
    callback: string,
    scopes?: string | null,
  ) => Promise<{
    code: string;
    verifier: string;
    signed: string;
  }>;
  exchange: (input: Record<string, string>) => Promise<Response>;
};

/** Shares the provider suite's real OTP session and disposable PostgreSQL fixture. */
export function oauthRenewalChecks(context: () => RenewalContext) {
  describe("C14 OAuth renewal and remembered permission boundaries", () => {
    it("remembers unchanged consent beyond eight hours but requires recent sign-in for new access", async () => {
      const {
        migrator,
        connections,
        access,
        actor,
        headers,
        origin,
        resource,
        protocol,
        authorize,
        exchange,
      } = context();
      const callback = `${origin}/synthetic-renewal-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic remembered connection",
        redirectUris: [callback],
        scopes: ["website:read", "website:write"],
        sourceOrigins: [],
      });
      const [session] = await migrator
        .select({ createdAt: sessionTable.createdAt })
        .from(sessionTable)
        .where(eq(sessionTable.id, actor.sessionId));
      const tokenRequest = (code: string, verifier: string) =>
        exchange({
          grant_type: "authorization_code",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          redirect_uri: callback,
          resource,
          code,
          code_verifier: verifier,
        });
      const request = async (scope: string, prompt?: string) => {
        const verifier = randomBytes(32).toString("base64url");
        const state = randomBytes(24).toString("base64url");
        const params = new URLSearchParams({
          client_id: client.clientId,
          redirect_uri: callback,
          resource,
          scope,
          state,
          response_type: "code",
          code_challenge_method: "S256",
          code_challenge: createHash("sha256")
            .update(verifier)
            .digest("base64url"),
          ...(prompt ? { prompt } : {}),
        });
        const response = await protocol(
          new Request(`${origin}/api/auth/oauth2/authorize?${params}`, {
            headers: new Headers([...headers, ["accept", "text/html"]]),
          }),
        );
        expect(response.status).toBe(302);
        return {
          returned: new URL(response.headers.get("location")!, origin),
          verifier,
          state,
        };
      };
      try {
        const flow = await authorize(client.clientId, callback);
        const issued = await tokenRequest(flow.code, flow.verifier);
        expect(issued.status).toBe(200);
        const token = (await issued.json()) as {
          access_token: string;
          refresh_token: string;
        };
        expect(Boolean(token.refresh_token)).toBe(true);
        const [refresh] = await migrator
          .select({
            expiresAt: oauthRefreshToken.expiresAt,
            createdAt: oauthRefreshToken.createdAt,
          })
          .from(oauthRefreshToken)
          .where(eq(oauthRefreshToken.clientId, client.clientId));
        expect(
          Math.round(
            (refresh!.expiresAt.getTime() - refresh!.createdAt.getTime()) /
              1000,
          ),
        ).toBe(7 * 24 * 60 * 60);
        // Whole seconds, as PostgreSQL date_trunc('second', ...) produced before.
        const agedConsent = new Date(
          Math.floor((Date.now() - 13 * 60 * 60_000) / 1000) * 1000,
        );
        await migrator
          .update(oauthConsent)
          .set({ updatedAt: agedConsent })
          .where(eq(oauthConsent.clientId, client.clientId));
        await migrator
          .update(sessionTable)
          .set({ createdAt: new Date(Date.now() - 13 * 60 * 60_000) })
          .where(eq(sessionTable.id, actor.sessionId));
        const { getActor } = await import("../../src/core/auth/actor");
        const agedActor = await getActor(headers);
        expect(agedActor).not.toBeNull();
        if (!agedActor)
          throw new Error("The real staff session must remain active.");
        expect((await access.authenticate(token.access_token)).scopes).toEqual([
          "website:read",
        ]);

        const remembered = await request("website:read");
        expect(remembered.returned.origin + remembered.returned.pathname).toBe(
          callback,
        );
        expect(
          remembered.returned.searchParams.get("state") === remembered.state,
        ).toBe(true);
        expect(remembered.returned.searchParams.get("error")).toBeNull();
        const exchanged = await tokenRequest(
          remembered.returned.searchParams.get("code")!,
          remembered.verifier,
        );
        expect(exchanged.status).toBe(200);
        const [unchanged] = await migrator
          .select({ updatedAt: oauthConsent.updatedAt })
          .from(oauthConsent)
          .where(eq(oauthConsent.clientId, client.clientId));
        expect(unchanged?.updatedAt).toEqual(agedConsent);
        expect((await access.authenticate(token.access_token)).scopes).toEqual([
          "website:read",
        ]);

        const review = await request("website:read", "consent");
        expect(review.returned.pathname).toBe("/oauth/consent");
        const query = review.returned.searchParams.toString();
        expect(
          await connections.details(agedActor, headers, query),
        ).toMatchObject({
          recentlyAuthenticated: false,
          approvedScopes: ["website:read", "offline_access"],
        });
        const same = await connections.consent(agedActor, headers, {
          oauth_query: query,
          accept: true,
          scopes: ["website:read", "offline_access"],
        });
        expect(new URL(same.url).searchParams.has("code")).toBe(true);

        const wider = await request("website:read website:write");
        expect(wider.returned.pathname).toBe("/oauth/consent");
        const input = {
          oauth_query: wider.returned.searchParams.toString(),
          accept: true,
        };
        await expect(
          connections.consent(agedActor, headers, {
            ...input,
            scopes: ["website:read", "website:write", "offline_access"],
          }),
        ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
        // The user may decline the new action without being forced to log in again.
        const narrower = await connections.consent(agedActor, headers, {
          ...input,
          scopes: ["website:read", "offline_access"],
        });
        const response = await tokenRequest(
          new URL(narrower.url).searchParams.get("code")!,
          wider.verifier,
        );
        expect(response.status).toBe(200);
        const narrowed = (await response.json()) as { access_token: string };
        expect(
          (await access.authenticate(narrowed.access_token)).scopes,
        ).toEqual(["website:read"]);
      } finally {
        await migrator
          .update(sessionTable)
          .set({ createdAt: session!.createdAt })
          .where(eq(sessionTable.id, actor.sessionId));
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
      }
    });

    it("does not restore permissions narrowed after the initial consent read", async () => {
      const { migrator, connections, actor, headers, origin, authorize } =
        context();
      const callback = `${origin}/synthetic-consent-race-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic concurrent consent",
        redirectUris: [callback],
        scopes: ["website:read", "website:write"],
        sourceOrigins: [],
      });
      const [session] = await migrator
        .select({ createdAt: sessionTable.createdAt })
        .from(sessionTable)
        .where(eq(sessionTable.id, actor.sessionId));
      const { services } = await import("../../src/composition/services");
      const consume = services.limiter.consume.bind(services.limiter);
      const narrowing = vi.spyOn(services.limiter, "consume");
      const broadScopes = ["website:read", "website:write", "offline_access"];
      const narrowScopes = ["website:read", "offline_access"];
      try {
        const flow = await authorize(
          client.clientId,
          callback,
          broadScopes.join(" "),
        );
        await migrator
          .update(sessionTable)
          .set({ createdAt: new Date(Date.now() - 13 * 60 * 60_000) })
          .where(eq(sessionTable.id, actor.sessionId));
        const { getActor } = await import("../../src/core/auth/actor");
        const agedActor = await getActor(headers);
        expect(agedActor).not.toBeNull();
        if (!agedActor)
          throw new Error("The real staff session must remain active.");
        expect(
          await connections.details(agedActor, headers, flow.signed),
        ).toMatchObject({
          recentlyAuthenticated: false,
          approvedScopes: broadScopes,
        });
        narrowing.mockClear().mockImplementationOnce(async (...args) => {
          expect(args[0]).toBe("oauth-consent");
          // Another tab commits a narrower approval after details was read.
          const changed = await migrator
            .update(oauthConsent)
            .set({
              scopes: narrowScopes,
              updatedAt: new Date(Math.floor(Date.now() / 1000) * 1000),
            })
            .where(
              and(
                eq(oauthConsent.clientId, client.clientId),
                eq(oauthConsent.userId, actor.userId),
              ),
            );
          expect(affectedRows(changed)).toBe(1);
          await consume(...args);
        });
        await expect(
          connections.consent(agedActor, headers, {
            oauth_query: flow.signed,
            accept: true,
            scopes: broadScopes,
          }),
        ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
        expect(narrowing).toHaveBeenCalledOnce();
        const [saved] = await migrator
          .select({ scopes: oauthConsent.scopes })
          .from(oauthConsent)
          .where(
            and(
              eq(oauthConsent.clientId, client.clientId),
              eq(oauthConsent.userId, actor.userId),
            ),
          );
        expect(saved?.scopes).toEqual(narrowScopes);
      } finally {
        narrowing.mockRestore();
        await migrator
          .update(sessionTable)
          .set({ createdAt: session!.createdAt })
          .where(eq(sessionTable.id, actor.sessionId));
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
