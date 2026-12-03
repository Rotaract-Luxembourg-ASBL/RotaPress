import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { rateLimit } from "@schema/auth";
import { membership } from "@schema/club";
import type { RenewalContext } from "./oauth-renewal-cases";
import { removeOAuthConnection } from "./oauth-test-cleanup";

type Tokens = { access_token: string; refresh_token: string };

/*
 * Renewal guards from the review of the access fixes:
 * - a renewal never carries an AI app past its holder's current role;
 * - credentials sent as HTTP Basic are read by this server, which counts and
 *   locks the client, and the header itself never reaches the provider.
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

  describe("C14 a secret sent as HTTP Basic is checked here, not forwarded", () => {
    it("counts a renewal authenticated with HTTP Basic like one in the body", async () => {
      const { migrator, connections, actor, headers, origin, protocol } =
        context();
      const renewals = async (clientId: string) => {
        const [row] = await migrator
          .select({ count: rateLimit.count })
          .from(rateLimit)
          .where(
            eq(
              rateLimit.key,
              `app:oauth-client:token:${createHash("sha256").update(clientId).digest("hex")}`,
            ),
          );
        return row?.count ?? 0;
      };
      const callback = `${origin}/synthetic-header-credentials-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic header credentials app",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
      });
      try {
        const tokens = await connect(client, callback);
        const before = await renewals(client.clientId);
        // The body names the client; the secret rides in the header. This
        // server reads it, so the renewal is counted and locked like any other.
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
        expect(renewal.status).toBe(200);
        expect(await renewal.text()).toContain("access_token");
        expect(await renewals(client.clientId)).toBe(before + 1);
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
