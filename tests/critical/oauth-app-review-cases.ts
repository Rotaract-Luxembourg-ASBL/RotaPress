import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { oauthClient } from "@schema/oauth";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RenewalContext } from "./oauth-renewal-cases";
import { removeOAuthConnection } from "./oauth-test-cleanup";

/*
 * What the review page shows before anyone approves an AI app, and how many
 * connections the requests leave behind:
 * - the app is named by where this request's answer goes, never by an
 *   earlier request, so the warning names the app the person must have used;
 * - a request that names no action starts with reading only ticked;
 * - requests for one app that arrive together make one connection.
 */
const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
const chatgptCallback = "https://chatgpt.com/connector_platform_oauth_redirect";
const address = "https://apps.example.org/synthetic/review-client.json";

export function oauthAppReviewChecks(context: () => RenewalContext) {
  afterEach(() => vi.restoreAllMocks());

  /** The app's published document, as it reads right now. */
  const published: { redirect_uris: string[] } = { redirect_uris: [] };
  async function publish() {
    const { appDocuments } = await import("../../src/composition/automation");
    const { documentIdentity } =
      await import("../../src/integrations/automation/oauth/app_identity");
    vi.spyOn(appDocuments, "read").mockImplementation(async (requested) =>
      documentIdentity(
        requested,
        JSON.stringify({
          client_id: address,
          client_name: "Synthetic review app",
          token_endpoint_auth_method: "none",
          ...published,
        }),
      ),
    );
  }

  async function start(
    clientId: string,
    callback: string,
    changes: Record<string, string> = {},
  ) {
    const { origin, headers, protocol } = context();
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      state: randomBytes(24).toString("base64url"),
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      ...changes,
    });
    const response = await protocol(
      new Request(`${origin}/api/auth/oauth2/authorize?${query}`, {
        headers: new Headers([...headers, ["accept", "text/html"]]),
      }),
    );
    expect(response.status).toBe(302);
    return new URL(response.headers.get("location")!, origin);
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

  const stored = async (clientId: string) => {
    const { migrator } = context();
    const [row] = await migrator
      .select({ name: oauthClient.name })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId));
    return row?.name;
  };
  const connectionsFor = async (id: string) => {
    const { migrator, actor } = context();
    const rows = await migrator
      .select({
        clientId: oauthClient.clientId,
        metadata: oauthClient.metadata,
      })
      .from(oauthClient)
      .where(eq(oauthClient.userId, actor.userId));
    return rows.filter((row) =>
      (typeof row.metadata === "string"
        ? row.metadata
        : JSON.stringify(row.metadata)
      ).includes(id),
    );
  };

  describe("C14 the review page names the app the answer goes to", () => {
    it("names each request by its own callback, never by an earlier one", async () => {
      const { connections, actor, headers } = context();
      await publish();
      published.redirect_uris = [claudeCallback];
      let clientId: string | undefined;
      try {
        const first = await review(await start(address, claudeCallback));
        clientId = first.details.clientId;
        expect(first.details.name).toBe("Claude");
        expect(first.details.app).toMatchObject({ local: false });
        await connections.consent(actor, headers, {
          oauth_query: first.signed,
          expectedRevision: first.details.permissionsRevision,
          accept: true,
          scopes: first.details.suggestedScopes,
        });
        // The same address now names another vendor's callback: the warning
        // and the person's list both follow it, on the same connection.
        published.redirect_uris = [chatgptCallback];
        const second = await review(await start(address, chatgptCallback));
        expect(second.details.clientId).toBe(clientId);
        expect(second.details.name).toBe("ChatGPT");
        expect(await stored(clientId)).toBe("ChatGPT");
        // One app's callbacks only: a document naming two vendors is refused.
        published.redirect_uris = [claudeCallback, chatgptCallback];
        const refused = await start(address, chatgptCallback);
        expect(refused.pathname).toBe("/oauth/error");
        expect(refused.searchParams.get("error")).toBe("invalid_client");
      } finally {
        if (clientId)
          await removeOAuthConnection(connections, actor, headers, clientId);
      }
    });

    it("refuses a self-registration that lists two vendors' callbacks", async () => {
      const { origin } = context();
      const routes = await import("../../src/app/api/auth/[...all]/route");
      const register = (redirectUris: string[]) =>
        routes.POST(
          new Request(`${origin}/api/auth/oauth2/register`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              redirect_uris: redirectUris,
              token_endpoint_auth_method: "none",
            }),
          }),
        );
      const mixed = await register([claudeCallback, chatgptCallback]);
      expect(mixed.status).toBe(400);
      expect(await mixed.json()).toMatchObject({
        error: "invalid_redirect_uri",
      });
      // A vendor's callback beside ones on this computer is still one app.
      const desktop = await register([
        "https://vscode.dev/redirect",
        "http://127.0.0.1:33418/",
      ]);
      expect(desktop.status).toBe(201);
    });
  });

  describe("C14 a hand-made connection starts with what the app named", () => {
    it("ticks reading only when the request names no action", async () => {
      const { connections, actor, headers, origin } = context();
      const callback = `${origin}/synthetic-unnamed-actions-callback`;
      const client = await connections.create(actor, headers, {
        name: "Synthetic unnamed actions connection",
        redirectUris: [callback],
        scopes: ["website:read", "website:write", "members:read"],
        sourceOrigins: [],
      });
      const allowed = [
        "members:read",
        "offline_access",
        "website:read",
        "website:write",
      ];
      const sorted = (scopes: string[]) => [...scopes].sort();
      try {
        const unnamed: Record<string, string>[] = [
          { scope: "openid" },
          { scope: "offline_access" },
          {},
        ];
        for (const changes of unnamed) {
          const { details } = await review(
            await start(client.clientId, callback, {
              ...changes,
              prompt: "consent",
            }),
          );
          // Every allowed action is listed; only reading the club's own
          // content is ticked, never a change or people's private records.
          expect(sorted(details.scopes), JSON.stringify(changes)).toEqual(
            allowed,
          );
          expect(
            sorted(details.suggestedScopes),
            JSON.stringify(changes),
          ).toEqual(["offline_access", "website:read"]);
        }
        // Named actions are ticked as named, and the marker never adds any.
        const named = await review(
          await start(client.clientId, callback, {
            scope: "website:write",
            prompt: "consent",
          }),
        );
        expect(sorted(named.details.suggestedScopes)).toEqual([
          "offline_access",
          "website:write",
        ]);
        const marked = await review(
          await start(client.clientId, callback, {
            scope: "website:write",
            rp_actions: "none",
            prompt: "consent",
          }),
        );
        expect(marked.details.suggestedScopes).toEqual(["offline_access"]);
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

  describe("C14 requests for one app that arrive together", () => {
    it("make one connection, not two", async () => {
      const { actor, headers } = context();
      const { appConnections } =
        await import("../../src/composition/automation");
      const { issueRegisteredApp } =
        await import("../../src/integrations/automation/oauth/app_identity");
      const { identity } = issueRegisteredApp({
        client_name: "Synthetic twin requests",
        redirect_uris: [claudeCallback],
        token_endpoint_auth_method: "none",
      });
      const made = await Promise.all(
        [1, 2, 3].map(() => appConnections.forPerson(actor, headers, identity)),
      );
      try {
        expect(new Set(made).size).toBe(1);
        expect(await connectionsFor(identity.id)).toHaveLength(1);
      } finally {
        for (const row of await connectionsFor(identity.id))
          await appConnections.discard(row.clientId);
      }
    });
  });
}
