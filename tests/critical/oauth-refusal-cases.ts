import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { RenewalContext } from "./oauth-renewal-cases";
import { removeOAuthConnection } from "./oauth-test-cleanup";

/*
 * What the authorization server must refuse, checked against the real provider:
 * anything but S256 PKCE and the code flow, a callback that is not exactly the
 * registered one, self-registration by an app it does not recognise, and a
 * refresh token used twice. oauth-app-cases.ts covers the apps it does.
 */
export function oauthRefusalChecks(context: () => RenewalContext) {
  describe("C14 the authorization server refuses what it does not offer", () => {
    it("advertises only the code flow with S256 and registers no unrecognised app", async () => {
      const { origin } = context();
      const { oauthServerMetadata } =
        await import("../../src/integrations/automation/oauth/http");
      const metadata = (await (await oauthServerMetadata()).json()) as Record<
        string,
        unknown
      >;
      expect(metadata).toMatchObject({
        issuer: `${origin}/api/auth`,
        authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
        token_endpoint: `${origin}/api/auth/oauth2/token`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
        // How an app that names itself finds out it may ask.
        client_id_metadata_document_supported: true,
        registration_endpoint: `${origin}/api/auth/oauth2/register`,
        token_endpoint_auth_methods_supported: [
          "none",
          "client_secret_post",
          "client_secret_basic",
        ],
      });
      expect(metadata.scopes_supported).toContain("website:read");
      const routes = await import("../../src/app/api/auth/[...all]/route");
      // Registration answers, and refuses a callback it does not recognise.
      const registration = await routes.POST(
        new Request(`${origin}/api/auth/oauth2/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "Synthetic self-registration",
            redirect_uris: ["https://client.example/callback"],
          }),
        }),
      );
      expect(registration.status).toBe(400);
      expect(await registration.json()).toMatchObject({
        error: "invalid_redirect_uri",
      });
      // The provider's other endpoints are not reachable over HTTP at all.
      for (const path of [
        "/oauth2/consent",
        "/oauth2/introspect",
        "/oauth2/client",
        "/rotapress-oauth/caller",
        "/rotapress-oauth/validate",
        "/rotapress-oauth/grant",
      ]) {
        const response = await routes.POST(
          new Request(`${origin}/api/auth${path}`, {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify({
              client_name: "Synthetic self-registration",
              redirect_uris: ["https://client.example/callback"],
            }),
          }),
        );
        expect(response.status).toBe(404);
      }
    });

    it("issues no code without S256 PKCE or for a callback that is not exactly registered", async () => {
      const { connections, actor, headers, origin, resource, protocol } =
        context();
      const callback = "https://client.example/synthetic/callback";
      const client = await connections.create(actor, headers, {
        name: "Synthetic strict client",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
      });
      const request = (changes: Record<string, string | null>) => {
        const query = new URLSearchParams({
          client_id: client.clientId,
          redirect_uri: callback,
          resource,
          scope: "website:read",
          state: randomBytes(24).toString("base64url"),
          response_type: "code",
          code_challenge_method: "S256",
          code_challenge: createHash("sha256")
            .update(randomBytes(32))
            .digest("base64url"),
        });
        for (const [key, value] of Object.entries(changes))
          if (value === null) query.delete(key);
          else query.set(key, value);
        return protocol(
          new Request(`${origin}/api/auth/oauth2/authorize?${query}`, {
            headers: new Headers([...headers, ["accept", "text/html"]]),
          }),
        );
      };
      try {
        // The untouched request reaches the review, so each refusal below is
        // caused by the one thing that was changed.
        const accepted = await request({});
        expect(accepted.status).toBe(302);
        expect(
          new URL(accepted.headers.get("location")!, origin).pathname,
        ).toBe("/oauth/consent");
        const invalid: Record<string, string | null>[] = [
          { code_challenge: null },
          { code_challenge_method: null },
          { code_challenge_method: "plain" },
          { code_challenge: "short" },
          { response_type: "token" },
          { response_type: "code token" },
          { resource: `${origin}/api/v1` },
          { resource: "https://other.example.invalid/api/mcp" },
        ];
        for (const changes of invalid)
          expect((await request(changes)).status).toBe(400);
        // This server has one resource: an app that leaves it out is asking
        // for it, and the request is reviewed like any other.
        const unnamed = await request({ resource: null });
        expect(unnamed.status).toBe(302);
        const review = new URL(unnamed.headers.get("location")!, origin);
        expect(review.pathname).toBe("/oauth/consent");
        expect(review.searchParams.get("resource")).toBe(resource);
        for (const redirect of [
          `${callback}/more`,
          `${callback}?next=1`,
          `${callback}#fragment`,
          callback.replace("/callback", "/Callback"),
          callback.replace("client.example", "client.example.evil.example"),
          callback.replace("https://", "http://"),
          "https://client.example/",
          "javascript:alert(1)",
          "com.example.app:/callback",
        ]) {
          const refused = await request({ redirect_uri: redirect });
          const location = refused.headers.get("location");
          // Never a redirect to the unregistered address, and never a review.
          if (location) {
            const target = new URL(location, origin);
            expect(target.origin).toBe(origin);
            expect(target.pathname).not.toBe("/oauth/consent");
            expect(target.searchParams.has("code")).toBe(false);
          } else expect(refused.status).toBeGreaterThanOrEqual(400);
        }
      } finally {
        await removeOAuthConnection(
          connections,
          actor,
          headers,
          client.clientId,
        );
      }
    });

    // Plain http is for apps on the person's own computer only
    // (oauth-policy.test.ts lists what counts as one).
    it("registers only exact https callbacks", async () => {
      const { connections, actor, headers } = context();
      for (const redirect of [
        "http://client.example/callback",
        "https://*.client.example/callback",
        "https://client.example/callback?next=1",
        "https://client.example/callback#fragment",
        "https://user:pass@client.example/callback",
        "https://localhost/callback",
        "http://192.168.1.10/callback",
        "javascript:alert(1)",
        "com.example.app:/callback",
      ])
        await expect(
          connections.create(actor, headers, {
            name: "Synthetic loose callback",
            redirectUris: [redirect],
            scopes: ["website:read"],
            sourceOrigins: [],
          }),
        ).rejects.toBeDefined();
    });

    it("ends the whole connection when a replaced refresh token is used again", async () => {
      const { connections, access, actor, headers, origin } = context();
      const { authorize, exchange, resource } = context();
      const callback = `${origin}/synthetic-reuse-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic reused refresh token",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
      });
      const renew = (refreshToken: string) =>
        exchange({
          grant_type: "refresh_token",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          refresh_token: refreshToken,
        });
      try {
        const flow = await authorize(client.clientId, callback);
        const issued = await exchange({
          grant_type: "authorization_code",
          client_id: client.clientId,
          client_secret: client.clientSecret!,
          redirect_uri: callback,
          resource,
          code: flow.code,
          code_verifier: flow.verifier,
        });
        expect(issued.status).toBe(200);
        const first = (await issued.json()) as { refresh_token: string };
        const renewed = await renew(first.refresh_token);
        expect(renewed.status).toBe(200);
        const second = (await renewed.json()) as {
          access_token: string;
          refresh_token: string;
        };
        expect(second.refresh_token).not.toBe(first.refresh_token);
        // A code is single-use as well.
        expect(
          (
            await exchange({
              grant_type: "authorization_code",
              client_id: client.clientId,
              client_secret: client.clientSecret!,
              redirect_uri: callback,
              resource,
              code: flow.code,
              code_verifier: flow.verifier,
            })
          ).ok,
        ).toBe(false);
        // Past the short window that covers a client's network retry, the old
        // token is a stolen-token signal: it is refused and so is its successor.
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + 11_000);
        const replayed = await renew(first.refresh_token);
        expect(replayed.ok).toBe(false);
        const successor = await renew(second.refresh_token);
        expect(successor.ok).toBe(false);
        await expect(
          access.authenticate(second.access_token),
        ).rejects.toBeDefined();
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
