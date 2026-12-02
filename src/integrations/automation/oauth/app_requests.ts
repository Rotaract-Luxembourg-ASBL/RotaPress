import "server-only";
import { auth, visitorLimits } from "@/core/auth/server";
import type { TrustedActor } from "@/core/authorization/AuthorizationService";
import { authenticationAddress } from "@/core/auth/request_address";
import { unknownOAuthClients } from "@/core/auth/visitor_limits";
import { config } from "@/core/config";
import { DomainError } from "@/core/DomainError";
import { readBoundedBody } from "@/core/http";
import {
  appConnections,
  appDocuments,
  automationAvailability,
} from "@/composition/automation";
import { services } from "@/composition/services";
import {
  appIdentityKind,
  issueRegisteredApp,
  readRegisteredApp,
  registeredAppSecretMatches,
  type AppIdentity,
} from "./app_identity";
import { oauthErrorPath } from "./errors";
import { oauthHandoffSeconds, requestParameters } from "./handoff";
import { appForCallback, callbackCovered } from "./known_apps";
import { encodePendingOAuth, pendingOAuthCookie } from "./pending";

const noStore = { "Cache-Control": "no-store, private", Pragma: "no-cache" };

function errorPage(code: string) {
  return new Response(null, {
    status: 302,
    headers: {
      ...noStore,
      location: new URL(oauthErrorPath(code), config.APP_URL).href,
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * Sign in first, then come back to the same request. The request is the app's
 * own and grants nothing; it is kept in the hand-off cookie and started again
 * at the authorization endpoint once the person is signed in.
 */
function signInFirst(params: URLSearchParams) {
  const pending = new URLSearchParams({ rp_app: "1" });
  for (const key of requestParameters) {
    const value = params.get(key);
    if (value !== null) pending.set(key, value);
  }
  let cookie: string;
  try {
    cookie = encodePendingOAuth(pending.toString());
  } catch {
    return errorPage("invalid_request");
  }
  return new Response(null, {
    status: 302,
    headers: {
      ...noStore,
      location: new URL(
        "/sign-in?reauth=1&next=/oauth/continue",
        config.APP_URL,
      ).href,
      "Referrer-Policy": "no-referrer",
      "Set-Cookie": [
        `${pendingOAuthCookie}=${cookie}`,
        "Path=/",
        `Max-Age=${oauthHandoffSeconds}`,
        "HttpOnly",
        "SameSite=Lax",
        ...(new URL(config.APP_URL).protocol === "https:" ? ["Secure"] : []),
      ].join("; "),
    },
  });
}

/**
 * An authorization request from an app that named itself. Returns the
 * signed-in person's own connection for it, or the page to show instead.
 *
 * Nothing is fetched or stored for a visitor who is not signed in as someone
 * who may connect AI apps, and nothing at all for an app whose callback
 * address is not a recognised one.
 */
export async function appAuthorization(
  params: URLSearchParams,
  headers: Headers,
  actor: TrustedActor | null | undefined,
): Promise<{ clientId: string } | { response: Response }> {
  const presented = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  if (!appForCallback(redirectUri))
    return { response: errorPage("unauthorized_client") };
  if (!actor) return { response: signInFirst(params) };
  try {
    await services.authorization.require(actor, "integrations.manage");
  } catch {
    return { response: errorPage("access_denied") };
  }
  let identity: AppIdentity | null;
  try {
    if (appIdentityKind(presented) === "registered")
      identity = readRegisteredApp(presented);
    else {
      await services.limiter.consume("oauth-app-document", actor.userId, 30);
      identity = await appDocuments.read(presented);
    }
  } catch (error) {
    if (error instanceof DomainError && error.status === 429) throw error;
    return { response: errorPage("invalid_client") };
  }
  if (!identity) return { response: errorPage("invalid_client") };
  if (!callbackCovered(identity.redirectUris, redirectUri))
    return { response: errorPage("invalid_redirect") };
  try {
    return {
      clientId: await appConnections.forPerson(
        actor,
        headers,
        identity,
        redirectUri,
      ),
    };
  } catch (error) {
    if (error instanceof DomainError && error.status === 403)
      return { response: errorPage("access_denied") };
    throw error;
  }
}

export type AppGrantRequest = {
  client_id: string;
  client_secret?: string;
  code?: string;
  refresh_token?: string;
  token?: string;
};

/**
 * A token or revocation request from an app that named itself. The grant it
 * presents is held by the connection of the person who approved the app;
 * returns that connection's client ID.
 *
 * `invalid_client`: the ID is not one this installation issued, or its secret
 * is wrong. `invalid_grant`: the code or token is unknown, or belongs to a
 * connection made for a different app.
 */
export async function appGrantClient(
  input: AppGrantRequest,
): Promise<
  { clientId: string } | { error: "invalid_client" | "invalid_grant" }
> {
  const refused = async (error: "invalid_client" | "invalid_grant") => {
    // Anonymous guesses share the bucket of unregistered client ids.
    await visitorLimits.byInstallation(unknownOAuthClients);
    return { error };
  };
  const identity: AppIdentity | null =
    appIdentityKind(input.client_id) === "registered"
      ? readRegisteredApp(input.client_id)
      : {
          // No fetch here: what counts is that the grant was issued to a
          // connection made for exactly this address.
          kind: "document",
          id: input.client_id,
          name: "",
          redirectUris: [],
          authentication: "none",
        };
  if (!identity) return refused("invalid_client");
  if (
    identity.authentication === "none"
      ? input.client_secret !== undefined
      : !input.client_secret ||
        !registeredAppSecretMatches(identity.id, input.client_secret)
  )
    return refused("invalid_client");
  const grant = await auth.api.resolveAutomationOAuthGrant({
    body: {
      code: input.code,
      refresh_token: input.refresh_token,
      token: input.token,
    },
  });
  const clientId = grant.clientId
    ? await appConnections.forGrant(grant.clientId, identity)
    : null;
  return clientId ? { clientId } : refused("invalid_grant");
}

function registrationProblem(error: string, description: string, status = 400) {
  return Response.json(
    { error, error_description: description },
    { status, headers: { ...noStore, "Access-Control-Allow-Origin": "*" } },
  );
}

/**
 * Dynamic Client Registration (RFC 7591) for recognised apps. Open to anyone,
 * as the protocol requires, so it stores nothing (app_identity.ts) and the ID
 * it returns can only ever send a sign-in result to a recognised callback.
 */
export async function oauthRegistration(request: Request): Promise<Response> {
  try {
    if (
      request.headers.get("host") &&
      request.headers.get("host") !== new URL(config.APP_URL).host
    )
      return registrationProblem("invalid_request", "Unknown host.", 403);
    await automationAvailability.requireEnabled("mcp");
    const headers = new Headers(request.headers);
    headers.set(
      "x-forwarded-for",
      authenticationAddress(headers, config.ROTAPRESS_PROXY),
    );
    await visitorLimits.byAddress(headers, {
      scope: "oauth-register",
      max: 20,
      window: 60,
    });
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return registrationProblem(
        "invalid_client_metadata",
        "Send the client metadata as application/json.",
        415,
      );
    let input: unknown;
    try {
      input = JSON.parse(
        (await readBoundedBody(request, 8192)).toString("utf8"),
      );
    } catch {
      return registrationProblem(
        "invalid_client_metadata",
        "Send the client metadata as a JSON object of at most 8 KB.",
      );
    }
    const { identity, issuedAt, secret } = issueRegisteredApp(input);
    return Response.json(
      {
        client_id: identity.id,
        client_id_issued_at: issuedAt,
        client_name: identity.name,
        redirect_uris: identity.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: identity.authentication,
        ...(secret
          ? { client_secret: secret, client_secret_expires_at: 0 }
          : {}),
      },
      {
        status: 201,
        headers: { ...noStore, "Access-Control-Allow-Origin": "*" },
      },
    );
  } catch (error) {
    if (error instanceof DomainError && error.status === 400)
      return registrationProblem(error.code, error.message);
    const status =
      error instanceof Error && "status" in error && error.status === 429
        ? 429
        : error instanceof Error && "status" in error && error.status === 409
          ? 409
          : 400;
    return registrationProblem(
      status === 400 ? "invalid_client_metadata" : "temporarily_unavailable",
      status === 429
        ? "Too many registrations. Wait a minute."
        : status === 409
          ? "AI app connections are switched off on this installation."
          : "The registration could not be read.",
      status,
    );
  }
}
