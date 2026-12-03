import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { membership } from "@schema/club";
import { oauthClient } from "@schema/oauth";
import type { RenewalContext } from "./oauth-renewal-cases";
import { removeOAuthConnection } from "./oauth-test-cleanup";

type Tokens = { access_token: string; refresh_token: string };

/*
 * Renewal guards from the review of the access fixes:
 * - a renewal never carries an AI app past its holder's current role;
 * - only the request body authenticates a client at the token endpoint, so
 *   nothing reaches the provider that this server did not count and lock.
 */
export function oauthRenewalGuardChecks(context: () => RenewalContext) {
  const setRole = async (role: "owner" | "administrator" | "editor") => {
    const { migrator, actor } = context();
    await migrator
      .update(membership)
      .set({ role })
      .where(eq(membership.userId, actor.userId));
  };

  async function connect(
    client: { clientId: string; clientSecret?: string },
    callback: string,
    scopes?: string,
  ) {
    const { authorize, exchange, resource } = context();
    const flow = await authorize(client.clientId, callback, scopes);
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

  describe("C14 renewal follows the holder's current role", () => {
    it("renews an AI app's access only within its holder's current role", async () => {
      const { connections, access, actor, headers, origin, exchange } =
        context();
      const callback = `${origin}/synthetic-demoted-renewal-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic demoted renewal app",
        redirectUris: [callback],
        scopes: ["website:read", "access:ownership"],
        sourceOrigins: [],
      });
      const renew = (refreshToken: string) =>
        exchange({
          grant_type: "refresh_token",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          refresh_token: refreshToken,
        });
      const scopesOf = async (token: string) =>
        [...(await access.authenticate(token)).scopes].sort();
      try {
        const tokens = await connect(
          client,
          callback,
          "website:read access:ownership",
        );
        expect(await scopesOf(tokens.access_token)).toEqual([
          "access:ownership",
          "website:read",
        ]);
        // Owner made administrator: renewal works, without the owner-only action.
        await setRole("administrator");
        const renewed = await renew(tokens.refresh_token);
        expect(renewed.status).toBe(200);
        const next = (await renewed.json()) as Tokens;
        expect(await scopesOf(next.access_token)).toEqual(["website:read"]);
        // Administrator made editor: renewal hands out nothing at all.
        await setRole("editor");
        const refused = await renew(next.refresh_token);
        expect(refused.ok).toBe(false);
        const body = await refused.text();
        expect(body).not.toContain("access_token");
        expect(body).not.toContain("refresh_token");
        await expect(
          access.authenticate(next.access_token),
        ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      } finally {
        await setRole("owner");
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
      }
    });
  });

  describe("C14 only the body authenticates a client at the token endpoint", () => {
    it("never forwards header credentials the server did not check", async () => {
      const { migrator, connections, actor, headers, origin, protocol } =
        context();
      const callback = `${origin}/synthetic-header-credentials-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic header credentials app",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
      });
      try {
        const tokens = await connect(client, callback);
        // A registration with no stored method is one the provider would
        // accept HTTP Basic credentials for.
        await migrator
          .update(oauthClient)
          .set({ tokenEndpointAuthMethod: null })
          .where(eq(oauthClient.clientId, client.clientId));
        // The body names the client but proves nothing, so the server neither
        // counts nor locks the request; the secret rides in the header.
        const renewal = await protocol(
          new Request(`${origin}/api/auth/oauth2/token`, {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              authorization: `Basic ${Buffer.from(
                `${client.clientId}:${client.clientSecret!}`,
              ).toString("base64")}`,
            },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              client_id: client.clientId,
              refresh_token: tokens.refresh_token,
            }).toString(),
          }),
        );
        expect(renewal.ok).toBe(false);
        expect(await renewal.text()).not.toContain("access_token");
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
}
