import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { membership } from "@schema/club";
import { oauthClient } from "@schema/oauth";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RenewalContext } from "./oauth-renewal-cases";
import { removeOAuthConnection } from "./oauth-test-cleanup";

/*
 * AI apps that connect with no client ID made for them: the app names itself
 * with a published address (Claude, ChatGPT, VS Code) or registers itself
 * (Cursor, command-line apps). Checked against the real provider and database.
 *
 * What must hold: only a recognised callback is ever used, every approval is
 * the signed-in administrator's own connection, the app is reviewed every
 * time, and a request nobody approved leaves nothing usable behind.
 */
const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
const chatgptCallback = "https://chatgpt.com/connector_platform_oauth_redirect";
const claude = "https://claude.ai/synthetic/oauth-client.json";
const chatgpt = "https://chatgpt.com/synthetic/oauth-client.json";

type Tokens = { access_token: string; refresh_token?: string };

export function oauthAppChecks(context: () => RenewalContext) {
  afterEach(() => vi.restoreAllMocks());

  /** Serve these client documents instead of fetching them. */
  async function publish(documents: Record<string, object>) {
    const { appDocuments } = await import("../../src/composition/automation");
    const { documentIdentity } =
      await import("../../src/integrations/automation/oauth/app_identity");
    return vi
      .spyOn(appDocuments, "read")
      .mockImplementation(async (address) => {
        if (!documents[address]) throw new Error("Synthetic document missing.");
        return documentIdentity(address, JSON.stringify(documents[address]));
      });
  }
  const documents = {
    [claude]: {
      client_id: claude,
      client_name: "Claude",
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    // ChatGPT prefers a signed assertion and lists `none` as what else it can do.
    [chatgpt]: {
      client_id: chatgpt,
      client_name: "ChatGPT",
      redirect_uris: [chatgptCallback],
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
    },
  };

  /** An authorization request as the app's browser redirect would send it. */
  async function start(
    clientId: string,
    callback: string,
    changes: Record<string, string> = {},
    signedIn = true,
  ) {
    const { origin, headers, protocol } = context();
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(24).toString("base64url");
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      state,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      ...changes,
    });
    const response = await protocol(
      new Request(`${origin}/api/auth/oauth2/authorize?${query}`, {
        headers: signedIn
          ? new Headers([...headers, ["accept", "text/html"]])
          : { accept: "text/html" },
      }),
    );
    expect(response.status).toBe(302);
    return {
      location: new URL(response.headers.get("location")!, origin),
      response,
      verifier,
      state,
    };
  }

  async function review(location: URL) {
    const { connections, actor, headers } = context();
    expect(location.pathname).toBe("/oauth/consent");
    const signed = location.searchParams.toString();
    return {
      signed,
      details: await connections.details(actor, headers, signed),
    };
  }

  async function answer(
    signed: string,
    details: { permissionsRevision: string },
    scopes: string[] | false,
  ) {
    const { connections, actor, headers } = context();
    const result = await connections.consent(actor, headers, {
      oauth_query: signed,
      expectedRevision: details.permissionsRevision,
      accept: scopes !== false,
      scopes: scopes || [],
    });
    return new URL(result.url);
  }

  function token(input: Record<string, string>, authorization?: string) {
    const { origin, protocol } = context();
    return protocol(
      new Request(`${origin}/api/auth/oauth2/token`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          ...(authorization ? { authorization } : {}),
        },
        body: new URLSearchParams(input).toString(),
      }),
    );
  }

  /** The whole sign-in for one app, as the app would run it. */
  async function connect(clientId: string, callback: string) {
    const request = await start(clientId, callback);
    const { signed, details } = await review(request.location);
    const returned = await answer(signed, details, details.suggestedScopes);
    expect(returned.href.startsWith(`${callback}?`)).toBe(true);
    expect(returned.searchParams.get("state")).toBe(request.state);
    const response = await token({
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: callback,
      code: returned.searchParams.get("code")!,
      code_verifier: request.verifier,
    });
    expect(response.status).toBe(200);
    return { details, tokens: (await response.json()) as Tokens };
  }

  const rows = async () => {
    const { migrator, actor } = context();
    return migrator
      .select({
        clientId: oauthClient.clientId,
        metadata: oauthClient.metadata,
      })
      .from(oauthClient)
      .where(eq(oauthClient.userId, actor.userId));
  };
  const pending = async () =>
    (await rows()).filter((row) =>
      JSON.stringify(row.metadata).includes('"pending"'),
    );
  const remove = (clientId: string) => {
    const { connections, actor, headers } = context();
    return removeOAuthConnection(connections, actor, headers, clientId);
  };
  const register = async (body: unknown, type = "application/json") => {
    const { origin } = context();
    const routes = await import("../../src/app/api/auth/[...all]/route");
    return routes.POST(
      new Request(`${origin}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "content-type": type },
        body: JSON.stringify(body),
      }),
    );
  };
  const basic = (id: string, secret: string) =>
    `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`;

  describe("C14 AI apps that connect without a client ID made for them", () => {
    it("connects an app that publishes its own client ID, asking for every action and no resource", async () => {
      const { connections, access, actor, origin } = context();
      await publish(documents);
      const { oauthServerMetadata } =
        await import("../../src/integrations/automation/oauth/http");
      const published = (await (await oauthServerMetadata()).json()) as {
        scopes_supported: string[];
      };
      expect(published.scopes_supported).toContain("website:read");
      // As some apps do: everything the authorization server lists (which
      // includes actions no app gets this way), plus a name of their own.
      const request = await start(claude, claudeCallback, {
        scope: [...published.scopes_supported, "mcp:tools"].join(" "),
      });
      const { signed, details } = await review(request.location);
      expect(details).toMatchObject({
        name: "Claude",
        app: { local: false, firstTime: true },
        redirectUri: claudeCallback,
        resource: `${origin}/api/mcp`,
      });
      expect(details.scopes).not.toContain("mcp:tools");
      // Reading other websites needs an approved list; it is added by hand.
      expect(details.scopes).not.toContain("sources:read");
      expect(details.scopes).toContain("website:write");
      // Ticked to begin with: reading the club's own content, staying
      // connected. Changes and private records are for the person to add.
      expect(details.suggestedScopes).toContain("website:read");
      expect(details.suggestedScopes).toContain("offline_access");
      for (const scope of details.suggestedScopes)
        expect(
          scope === "offline_access" ||
            scope.endsWith(":read") ||
            ["media:inspect", "website:preview"].includes(scope),
          scope,
        ).toBe(true);
      for (const scope of [
        "members:read",
        "responses:read",
        "registrations:read",
        "guests:read",
        "files:download",
      ])
        expect(details.suggestedScopes).not.toContain(scope);
      // Not a connection until the person says yes.
      expect(
        (await connections.list(actor)).clients.some(
          (client) => client.clientId === details.clientId,
        ),
      ).toBe(false);
      expect((await pending()).map((row) => row.clientId)).toEqual([
        details.clientId,
      ]);
      const chosen = ["website:read", "calendar:read", "offline_access"];
      const returned = await answer(signed, details, chosen);
      expect(returned.href.startsWith(`${claudeCallback}?`)).toBe(true);
      expect(returned.searchParams.get("state")).toBe(request.state);
      expect(returned.searchParams.get("iss")).toBe(`${origin}/api/auth`);
      try {
        expect(await pending()).toEqual([]);
        const listed = (await connections.list(actor)).clients.find(
          (client) => client.clientId === details.clientId,
        );
        expect(listed).toMatchObject({
          name: "Claude",
          authentication: "none",
          redirectUris: [claudeCallback],
        });
        // The app keeps presenting its own address as the client ID.
        const issued = await token({
          grant_type: "authorization_code",
          client_id: claude,
          redirect_uri: claudeCallback,
          code: returned.searchParams.get("code")!,
          code_verifier: request.verifier,
        });
        expect(issued.status).toBe(200);
        expect(issued.headers.get("access-control-allow-origin")).toBe("*");
        const tokens = (await issued.json()) as Required<Tokens>;
        const principal = await access.authenticate(tokens.access_token);
        expect(principal.actor.userId).toBe(actor.userId);
        expect([...principal.scopes].sort()).toEqual(
          ["calendar:read", "website:read"].sort(),
        );
        const renewed = await token({
          grant_type: "refresh_token",
          client_id: claude,
          refresh_token: tokens.refresh_token,
        });
        expect(renewed.status).toBe(200);
        const next = (await renewed.json()) as Required<Tokens>;
        const { protocol } = context();
        const revoked = await protocol(
          new Request(`${origin}/api/auth/oauth2/revoke`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              token: next.refresh_token,
              client_id: claude,
            }).toString(),
          }),
        );
        expect(revoked.status).toBe(200);
        expect(
          (
            await token({
              grant_type: "refresh_token",
              client_id: claude,
              refresh_token: next.refresh_token,
            })
          ).ok,
        ).toBe(false);
      } finally {
        await remove(details.clientId);
      }
    });

    it("reviews such an app every time, and tells one that wants no questions to ask", async () => {
      await publish(documents);
      const first = await connect(chatgpt, chatgptCallback);
      try {
        expect(first.details.name).toBe("ChatGPT");
        // A link anyone can build: same app, same person, already approved.
        // It must reach the review, never come straight back with a code.
        const again = await start(chatgpt, chatgptCallback);
        const { details } = await review(again.location);
        expect(details.clientId).toBe(first.details.clientId);
        expect(details.app).toEqual({ local: false, firstTime: false });
        expect([...details.suggestedScopes].sort()).toEqual(
          [...first.details.suggestedScopes].sort(),
        );
        const silent = await start(chatgpt, chatgptCallback, {
          prompt: "none",
        });
        expect(silent.location.href.startsWith(`${chatgptCallback}?`)).toBe(
          true,
        );
        expect(silent.location.searchParams.get("error")).toBe(
          "consent_required",
        );
        expect(silent.location.searchParams.get("state")).toBe(silent.state);
        expect(silent.location.searchParams.has("code")).toBe(false);
        // One connection per person and app, however often it asks.
        expect(
          (await rows()).filter((row) =>
            JSON.stringify(row.metadata).includes(chatgpt),
          ).length,
        ).toBe(1);
      } finally {
        await remove(first.details.clientId);
      }
    });

    it("leaves nothing behind when the person says no", async () => {
      const { connections, actor } = context();
      await publish(documents);
      const before = (await rows()).length;
      const request = await start(claude, claudeCallback);
      const { signed, details } = await review(request.location);
      expect((await rows()).length).toBe(before + 1);
      const returned = await answer(signed, details, false);
      expect(returned.href.startsWith(`${claudeCallback}?`)).toBe(true);
      expect(returned.searchParams.get("error")).toBe("access_denied");
      expect(returned.searchParams.has("code")).toBe(false);
      expect((await rows()).length).toBe(before);
      expect(
        (await connections.list(actor)).clients.some(
          (client) => client.name === "Claude",
        ),
      ).toBe(false);
    });

    it("refuses an app it does not recognise, a callback the app did not publish, and anyone who may not connect apps", async () => {
      const { migrator, actor } = context();
      const fetched = await publish({
        ...documents,
        "https://apps.example.org/client.json": {
          client_id: "https://apps.example.org/client.json",
          client_name: "Claude",
          redirect_uris: ["https://apps.example.org/callback"],
        },
        "https://claude.ai/synthetic/other.json": {
          client_id: "https://claude.ai/synthetic/elsewhere.json",
          redirect_uris: [claudeCallback],
        },
        "https://claude.ai/synthetic/secret.json": {
          client_id: "https://claude.ai/synthetic/secret.json",
          redirect_uris: [claudeCallback],
          token_endpoint_auth_method: "client_secret_post",
        },
      });
      const before = (await rows()).length;
      const error = (location: URL) =>
        location.pathname === "/oauth/error"
          ? location.searchParams.get("error")
          : location.href;
      // Its name says Claude; its callback does not. Nothing is even fetched.
      expect(
        error(
          (
            await start(
              "https://apps.example.org/client.json",
              "https://apps.example.org/callback",
            )
          ).location,
        ),
      ).toBe("unauthorized_client");
      expect(fetched).not.toHaveBeenCalled();
      // A recognised callback, but not one this app published.
      expect(error((await start(claude, chatgptCallback)).location)).toBe(
        "invalid_redirect",
      );
      // A document that names another address, and one that needs a secret.
      for (const address of [
        "https://claude.ai/synthetic/other.json",
        "https://claude.ai/synthetic/secret.json",
        "https://claude.ai/synthetic/missing.json",
      ])
        expect(error((await start(address, claudeCallback)).location)).toBe(
          "invalid_client",
        );
      // Signed in, but not someone who may connect AI apps.
      await migrator
        .update(membership)
        .set({ role: "editor" })
        .where(eq(membership.userId, actor.userId));
      try {
        expect(error((await start(claude, claudeCallback)).location)).toBe(
          "access_denied",
        );
      } finally {
        await migrator
          .update(membership)
          .set({ role: "owner" })
          .where(eq(membership.userId, actor.userId));
      }
      expect((await rows()).length).toBe(before);
    });

    it("sends a visitor to sign in first and then starts the same request again", async () => {
      const fetched = await publish(documents);
      const before = (await rows()).length;
      const request = await start(
        claude,
        claudeCallback,
        { scope: "website:read" },
        false,
      );
      expect(request.location.pathname).toBe("/sign-in");
      expect(request.location.searchParams.get("next")).toBe("/oauth/continue");
      expect(fetched).not.toHaveBeenCalled();
      expect((await rows()).length).toBe(before);
      const cookie = request.response.headers.get("set-cookie") ?? "";
      expect(cookie).toContain("HttpOnly");
      const { decodePendingOAuth, pendingOAuthCookie } =
        await import("../../src/integrations/automation/oauth/pending");
      const { resumeAppRequest } =
        await import("../../src/integrations/automation/oauth/handoff");
      const kept = decodePendingOAuth(
        cookie.match(new RegExp(`${pendingOAuthCookie}=([^;]+)`))?.[1],
      );
      const resumed = new URL(resumeAppRequest(kept)!, "https://club.test");
      expect(resumed.pathname).toBe("/api/auth/oauth2/authorize");
      expect(Object.fromEntries(resumed.searchParams)).toMatchObject({
        client_id: claude,
        redirect_uri: claudeCallback,
        state: request.state,
        scope: "website:read",
      });
      // Only the app's own parameters come back: no prompt to skip the review.
      expect(resumed.searchParams.has("prompt")).toBe(false);
      // An ordinary hand-off (a signed provider request) is not such a request.
      expect(resumeAppRequest("client_id=x&redirect_uri=y&state=z")).toBeNull();
    });

    it("exchanges a code only for the app the connection was made for", async () => {
      const { connections, actor, headers, origin, authorize } = context();
      await publish(documents);
      const request = await start(claude, claudeCallback);
      const { signed, details } = await review(request.location);
      const returned = await answer(signed, details, details.suggestedScopes);
      const exchange = (clientId: string, extra: Record<string, string> = {}) =>
        token({
          grant_type: "authorization_code",
          client_id: clientId,
          redirect_uri: claudeCallback,
          code: returned.searchParams.get("code")!,
          code_verifier: request.verifier,
          ...extra,
        });
      const callback = `${origin}/synthetic-app-mix-callback`;
      const made = await connections.create(actor, headers, {
        name: "Synthetic hand-made connection",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
        authentication: "none",
      });
      try {
        // Another app's address, with Claude's code.
        const other = await exchange(chatgpt);
        expect(other.status).toBe(400);
        expect(await other.json()).toMatchObject({ error: "invalid_grant" });
        // A published address has no secret to send.
        const secret = await exchange(claude, { client_secret: "invented" });
        expect(secret.status).toBe(401);
        expect(await secret.json()).toMatchObject({ error: "invalid_client" });
        // A self-registration this installation never signed.
        const forged = `rpa_${Buffer.from(
          JSON.stringify({
            v: 1,
            n: "Forged",
            r: [claudeCallback],
            a: "none",
            t: 1,
          }),
        ).toString("base64url")}.${randomBytes(32).toString("base64url")}`;
        const unsigned = await exchange(forged);
        expect(unsigned.status).toBe(401);
        // A hand-made connection's code is not an app's code.
        const flow = await authorize(made.clientId, callback);
        const mixed = await token({
          grant_type: "authorization_code",
          client_id: claude,
          redirect_uri: callback,
          code: flow.code,
          code_verifier: flow.verifier,
        });
        expect(mixed.status).toBe(400);
        expect(await mixed.json()).toMatchObject({ error: "invalid_grant" });
        // None of that used the code up: the right app still gets its token.
        expect((await exchange(claude)).status).toBe(200);
      } finally {
        await remove(made.clientId);
        await remove(details.clientId);
      }
    });

    it("registers an app on the person's own computer without storing anything, and lets it listen on any port", async () => {
      const { access, actor } = context();
      const before = (await rows()).length;
      const registered = await register({
        client_name: "Synthetic‮ CLI\n",
        redirect_uris: ["http://127.0.0.1:33418/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        logo_uri: "https://apps.example.org/logo.png",
      });
      expect(registered.status).toBe(201);
      const app = (await registered.json()) as Record<string, unknown>;
      expect(app).toMatchObject({
        client_name: "Synthetic CLI",
        redirect_uris: ["http://127.0.0.1:33418/callback"],
        token_endpoint_auth_method: "none",
      });
      expect(String(app.client_id).startsWith("rpa_")).toBe(true);
      expect(app.client_secret).toBeUndefined();
      expect((await rows()).length).toBe(before);
      for (const [body, error] of [
        [
          { redirect_uris: ["https://apps.example.org/cb"] },
          "invalid_redirect_uri",
        ],
        [
          {
            redirect_uris: [
              "http://127.0.0.1:1/callback",
              "https://apps.example.org/cb",
            ],
          },
          "invalid_redirect_uri",
        ],
        [
          { redirect_uris: ["http://192.168.1.20/callback"] },
          "invalid_redirect_uri",
        ],
        [{ redirect_uris: [] }, "invalid_client_metadata"],
        [{ client_name: "No callbacks" }, "invalid_client_metadata"],
        [
          {
            redirect_uris: ["http://127.0.0.1:1/callback"],
            response_types: ["token"],
          },
          "invalid_client_metadata",
        ],
        [
          {
            redirect_uris: ["http://127.0.0.1:1/callback"],
            token_endpoint_auth_method: "private_key_jwt",
          },
          "invalid_client_metadata",
        ],
      ] as const) {
        const refused = await register(body);
        expect(refused.status, JSON.stringify(body)).toBe(400);
        expect(await refused.json()).toMatchObject({ error });
      }
      expect((await register({}, "text/plain")).status).toBe(415);
      // The app listens on whichever port is free this time.
      const callback = "http://127.0.0.1:51999/callback";
      const { details, tokens } = await connect(
        String(app.client_id),
        callback,
      );
      try {
        expect(details).toMatchObject({
          name: "Synthetic CLI",
          app: { local: true, firstTime: true },
          redirectUri: callback,
        });
        expect(
          (await access.authenticate(tokens.access_token)).actor.userId,
        ).toBe(actor.userId);
        // Only the port may differ.
        const elsewhere = await start(
          String(app.client_id),
          "http://127.0.0.1:51999/other",
        );
        expect(elsewhere.location.pathname).toBe("/oauth/error");
      } finally {
        await remove(details.clientId);
      }
    });

    it("gives a self-registered app that wants one a secret, sent as Basic or in the body", async () => {
      const callback = "https://www.cursor.com/agents/mcp/oauth/callback";
      // RFC 7591: an app that names no method is asking for client_secret_basic.
      const registered = await register({
        client_name: "Synthetic agent",
        redirect_uris: [callback],
      });
      expect(registered.status).toBe(201);
      const app = (await registered.json()) as {
        client_id: string;
        client_secret: string;
        client_secret_expires_at: number;
        token_endpoint_auth_method: string;
      };
      expect(app.token_endpoint_auth_method).toBe("client_secret_basic");
      expect(app.client_secret.startsWith("rps_")).toBe(true);
      expect(app.client_secret_expires_at).toBe(0);
      const request = await start(app.client_id, callback);
      const { signed, details } = await review(request.location);
      expect(details.name).toBe("Cursor");
      const returned = await answer(signed, details, details.suggestedScopes);
      const input = {
        grant_type: "authorization_code",
        redirect_uri: callback,
        code: returned.searchParams.get("code")!,
        code_verifier: request.verifier,
      };
      try {
        const none = await token({ ...input, client_id: app.client_id });
        expect(none.status).toBe(401);
        const wrong = await token(input, basic(app.client_id, "rps_invented"));
        expect(wrong.status).toBe(401);
        expect(wrong.headers.get("www-authenticate")).toContain("Basic");
        // Both forms at once is refused, whichever secret they carry.
        expect(
          (
            await token(
              { ...input, client_secret: app.client_secret },
              basic(app.client_id, app.client_secret),
            )
          ).status,
        ).toBe(400);
        const issued = await token(
          input,
          basic(app.client_id, app.client_secret),
        );
        expect(issued.status).toBe(200);
        const tokens = (await issued.json()) as Required<Tokens>;
        const renewed = await token({
          grant_type: "refresh_token",
          client_id: app.client_id,
          client_secret: app.client_secret,
          refresh_token: tokens.refresh_token,
        });
        expect(renewed.status).toBe(200);
      } finally {
        await remove(details.clientId);
      }
    });

    it("keeps only a few unanswered requests per person", async () => {
      const { migrator } = context();
      const ids: string[] = [];
      for (let index = 0; index < 6; index += 1) {
        const registered = await register({
          client_name: `Synthetic unanswered ${index}`,
          redirect_uris: [`http://127.0.0.1:4000/callback-${index}`],
          token_endpoint_auth_method: "none",
        });
        const app = (await registered.json()) as { client_id: string };
        const request = await start(
          app.client_id,
          `http://127.0.0.1:4000/callback-${index}`,
        );
        ids.push((await review(request.location)).details.clientId);
      }
      const waiting = (await pending()).map((row) => row.clientId);
      try {
        expect(waiting.length).toBeLessThanOrEqual(4);
        // The newest stay; the oldest were removed to make room.
        expect(waiting).toContain(ids[5]);
        expect(waiting).not.toContain(ids[0]);
      } finally {
        for (const clientId of waiting)
          await migrator
            .delete(oauthClient)
            .where(eq(oauthClient.clientId, clientId));
      }
    });
  });

  describe("C14 connections made by hand work with apps that differ in small ways", () => {
    it("accepts the client secret as HTTP Basic, and narrows a request to what the connection allows", async () => {
      const { connections, actor, headers, origin, authorize, access } =
        context();
      const callback = `${origin}/synthetic-basic-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic Basic connection",
        redirectUris: [callback],
        scopes: ["website:read"],
        sourceOrigins: [],
        authentication: "client_secret_post",
      });
      try {
        const flow = await authorize(client.clientId, callback);
        const input = {
          grant_type: "authorization_code",
          redirect_uri: callback,
          code: flow.code,
          code_verifier: flow.verifier,
        };
        expect(
          (await token(input, basic(client.clientId, "invented"))).ok,
        ).toBe(false);
        expect((await token(input, "Basic not-base64!")).status).toBe(401);
        const again = await authorize(client.clientId, callback);
        const issued = await token(
          { ...input, code: again.code, code_verifier: again.verifier },
          basic(client.clientId, client.clientSecret!),
        );
        expect(issued.status).toBe(200);
        const tokens = (await issued.json()) as Required<Tokens>;
        expect((await access.authenticate(tokens.access_token)).scopes).toEqual(
          ["website:read"],
        );
        // More than the connection allows, and a name this server does not
        // know: the request is narrowed, never widened and never refused.
        const wide = await start(client.clientId, callback, {
          scope: "website:read website:write calendar:publish mcp:tools",
          prompt: "consent",
        });
        expect((await review(wide.location)).details.scopes).toEqual([
          "website:read",
          "offline_access",
        ]);
        // Nothing this server knows at all: the connection's own selection.
        const unknown = await start(client.clientId, callback, {
          scope: "mcp:tools openid",
          prompt: "consent",
        });
        expect((await review(unknown.location)).details.scopes).toEqual([
          "website:read",
          "offline_access",
        ]);
      } finally {
        await remove(client.clientId);
      }
    });

    it("lets a hand-made connection for an app on this computer use any port", async () => {
      const { connections, actor, headers } = context();
      const client = await connections.create(actor, headers, {
        name: "Synthetic desktop connection",
        redirectUris: ["http://localhost:1/callback"],
        scopes: ["website:read"],
        sourceOrigins: [],
        authentication: "none",
      });
      try {
        const callback = "http://localhost:40123/callback";
        const request = await start(client.clientId, callback, {
          prompt: "consent",
        });
        const { signed, details } = await review(request.location);
        // A connection made by hand is not "an app that connected by itself".
        expect(details.app).toBeNull();
        expect(details.suggestedScopes).toEqual(details.scopes);
        const returned = await answer(signed, details, details.scopes);
        expect(returned.href.startsWith(`${callback}?`)).toBe(true);
      } finally {
        await remove(client.clientId);
      }
    });
  });
}
