import "server-only";
import { z } from "zod";
import { authenticationHandler, auth, visitorLimits } from "@/core/auth/server";
import { eq } from "drizzle-orm";
import { oauthClient } from "@schema/oauth";
import { authenticationAddress } from "@/core/auth/request_address";
import {
  oauthClientBuckets,
  unknownOAuthClients,
} from "@/core/auth/visitor_limits";
import { getActor } from "@/core/auth/actor";
import { config } from "@/core/config";
import { readBoundedBody } from "@/core/http";
import { oauthAccess, automationAvailability } from "@/composition/automation";
import { services } from "@/composition/services";
import {
  automationIssuer,
  automationResource,
} from "@/core/auth/automation_oauth";
import { db } from "@/infrastructure/database/client";
import { withOAuthGrantLock } from "./grant_lock";
import { oauthErrorPath } from "./errors";
import { appIdentityKind } from "./app_identity";
import { appAuthorization, appGrantClient } from "./app_requests";
import { unnamedActionsParameter } from "./policy";

const tokenInput = z.strictObject({
  grant_type: z.enum(["authorization_code", "refresh_token"]),
  client_id: z.string().min(1).max(1200).optional(),
  client_secret: z.string().min(1).max(300).optional(),
  code: z.string().min(1).max(500).optional(),
  code_verifier: z
    .string()
    .regex(/^[A-Za-z0-9._~-]{43,128}$/)
    .optional(),
  redirect_uri: z.url().max(1000).optional(),
  refresh_token: z.string().min(1).max(300).optional(),
  resource: z.literal(automationResource).optional(),
  scope: z.string().max(2000).optional(),
});
const revokeInput = z.strictObject({
  token: z.string().min(1).max(500),
  token_type_hint: z.enum(["access_token", "refresh_token"]).optional(),
  client_id: z.string().min(1).max(1200).optional(),
  client_secret: z.string().min(1).max(300).optional(),
});

/**
 * A client id is public: it travels in authorization links. Nothing is counted
 * or locked for a client because a request names it, or anyone could keep a real
 * AI app from signing in or renewing its access. Unregistered ids share one
 * small bucket without the trusted proxy; a registered client is returned so the
 * caller can be authenticated first.
 */
async function registeredClient(clientId: string | null | undefined) {
  const [client] = clientId
    ? await db
        .select({
          disabled: oauthClient.disabled,
          userId: oauthClient.userId,
          scopes: oauthClient.scopes,
        })
        .from(oauthClient)
        .where(eq(oauthClient.clientId, clientId))
    : [];
  if (client && client.disabled !== true) return client;
  await visitorLimits.byInstallation(unknownOAuthClients);
  return undefined;
}

/** One protocol step of a client whose caller has been authenticated. */
async function countClient(
  path: keyof typeof oauthClientBuckets,
  clientId: string,
) {
  const bucket = oauthClientBuckets[path];
  await services.limiter.consume(
    bucket.scope,
    clientId,
    bucket.max,
    bucket.window,
  );
}

function problem(error = "invalid_request", status = 400, basic = false) {
  return Response.json(
    {
      error,
      error_description:
        "The OAuth request is invalid or no longer authorized. Start the connection again.",
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
        "Access-Control-Allow-Origin": "*",
        ...(basic ? { "WWW-Authenticate": 'Basic realm="RotaPress"' } : {}),
      },
    },
  );
}

/**
 * Client credentials sent as HTTP Basic (RFC 6749 section 2.3.1): some apps
 * only send them this way. Both parts are form-encoded before base64.
 */
function basicCredentials(header: string | null) {
  if (!header || !/^Basic +/i.test(header)) return null;
  let text: string;
  try {
    text = Buffer.from(header.replace(/^Basic +/i, ""), "base64").toString(
      "utf8",
    );
  } catch {
    return "invalid" as const;
  }
  const split = text.indexOf(":");
  if (split < 1 || text.length > 1600) return "invalid" as const;
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value.replace(/\+/g, " "));
    } catch {
      return value;
    }
  };
  const id = decode(text.slice(0, split));
  const secret = decode(text.slice(split + 1));
  return id && secret ? { id, secret } : ("invalid" as const);
}

/** Only protocol endpoints are forwarded. Management/consent stay behind our staff boundary. */
export async function oauthProtocolRequest(
  request: Request,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/auth/, "");
    if (path === "/oauth2/authorize" || path === "/oauth2/token")
      await automationAvailability.requireEnabled("mcp");
    if (
      request.headers.get("host") &&
      request.headers.get("host") !== new URL(config.APP_URL).host
    )
      return problem("invalid_request", 403);
    const headers = new Headers(request.headers);
    const address = authenticationAddress(headers, config.ROTAPRESS_PROXY);
    headers.set("x-real-ip", address);
    headers.set("x-forwarded-for", address);
    await visitorLimits.byAddress(headers, {
      scope: "oauth-protocol",
      max: 120,
      window: 60,
    });
    let forwarded: Request;
    // The client this request is known to come from: its signed-in owner at
    // authorization, the client itself at the token and revocation endpoints.
    let authenticatedClient: string | undefined;
    if (path === "/oauth2/authorize" && request.method === "GET") {
      const params = url.searchParams;
      // This server has one resource. An app that leaves it out still gets a
      // token for it and nothing else.
      if (!params.has("resource")) params.set("resource", automationResource);
      if (
        url.search.length > 6000 ||
        [...params.keys()].some((key) => params.getAll(key).length !== 1) ||
        params.getAll("resource").length !== 1 ||
        params.get("resource") !== automationResource ||
        params.get("response_type") !== "code" ||
        params.get("code_challenge_method") !== "S256" ||
        !/^[A-Za-z0-9_-]{43}$/.test(params.get("code_challenge") ?? "") ||
        !params.get("state") ||
        (params.has("scope") && !params.get("scope")?.trim())
      )
        return problem();
      const actor = await getActor(headers);
      // An app that names itself (a published document or a self-registration)
      // is given the signed-in person's own connection for it.
      const selfNamed = appIdentityKind(params.get("client_id")) !== null;
      if (selfNamed) {
        const mapped = await appAuthorization(params, headers, actor);
        if ("response" in mapped) return mapped.response;
        params.set("client_id", mapped.clientId);
        // Such a request is reviewed every time (below), so one that asks for
        // an answer without showing anything is told so. Its callback has
        // been checked against the app by now.
        if ((params.get("prompt") ?? "").split(/\s+/).includes("none")) {
          const back = new URL(params.get("redirect_uri")!);
          back.searchParams.set("error", "consent_required");
          back.searchParams.set("state", params.get("state")!);
          back.searchParams.set("iss", automationIssuer);
          return new Response(null, {
            status: 302,
            headers: {
              location: back.href,
              "Cache-Control": "no-store, private",
              "Referrer-Policy": "no-referrer",
            },
          });
        }
      }
      const client = await registeredClient(params.get("client_id"));
      // Apps often ask for every scope this server publishes, or for names of
      // their own: what the connection does not allow is left out rather than
      // refused (RFC 6749 section 3.3), and the person still chooses on the
      // review page. Offer renewal even for clients that request only an
      // application action; it stays visible and optional there. A request
      // that names no allowed action (no scope, `openid`, only renewal) lists
      // every action the connection allows, Better Auth's registered
      // defaults, with reading only ticked: nothing the app did not name.
      const allowed = client ? new Set(client.scopes ?? []) : null;
      const scopes = (params.get("scope") ?? "")
        .split(/\s+/)
        .filter((scope) => scope && (!allowed || allowed.has(scope)));
      if (scopes.some((scope) => scope !== "offline_access")) {
        if (!scopes.includes("offline_access")) scopes.push("offline_access");
        params.set("scope", scopes.join(" "));
      } else {
        params.delete("scope");
        params.set(unnamedActionsParameter, "none");
      }
      // Better Auth remembers matching scope/resource consent. Honor an explicit
      // client prompt, including consent/login/none, rather than forcing a review.
      // A changed browser/network must not reuse consent to bypass identity review.
      // An app that named itself shares its client ID with every installation of
      // that app, so a remembered approval would let a link start a connection
      // for somebody else's copy of it: such a request is always reviewed.
      if (actor?.sessionContextChanged) params.set("prompt", "login consent");
      else if (selfNamed) params.set("prompt", "consent");
      // Only the owner's own session can be issued a code for this client.
      if (client && actor && client.userId === actor.userId) {
        authenticatedClient = params.get("client_id")!;
        await countClient(path, authenticatedClient);
      }
      forwarded = new Request(url, { headers });
    } else if (
      ["/oauth2/token", "/oauth2/revoke"].includes(path) &&
      request.method === "POST"
    ) {
      const type = headers.get("content-type")?.split(";")[0];
      const text = (await readBoundedBody(request, 16384)).toString("utf8");
      let input: unknown;
      if (type === "application/x-www-form-urlencoded") {
        const params = new URLSearchParams(text);
        if ([...params.keys()].some((key) => params.getAll(key).length !== 1))
          return problem();
        input = Object.fromEntries(params);
      } else if (type === "application/json") input = JSON.parse(text);
      else return problem("invalid_request", 415);
      const parsed =
        path === "/oauth2/token"
          ? tokenInput.parse(input)
          : revokeInput.parse(input);
      // This server has exactly one MCP resource. The provider also checks the
      // stored grant and client-resource registration.
      if ("grant_type" in parsed && !parsed.resource)
        parsed.resource = automationResource;
      // Clients authenticate with a secret in the body, as HTTP Basic, or not
      // at all (public clients with PKCE). Never with both forms at once. The
      // header is read here and never forwarded: the provider sees only the
      // body this handler counted and locked.
      const basic = basicCredentials(headers.get("authorization"));
      headers.delete("authorization");
      if (basic === "invalid") return problem("invalid_client", 401, true);
      if (basic) {
        if (
          parsed.client_secret !== undefined ||
          (parsed.client_id !== undefined && parsed.client_id !== basic.id)
        )
          return problem();
        parsed.client_id = basic.id;
        parsed.client_secret = basic.secret;
      }
      if (appIdentityKind(parsed.client_id)) {
        const mapped = await appGrantClient({
          client_id: parsed.client_id!,
          client_secret: parsed.client_secret,
          ...("grant_type" in parsed
            ? { code: parsed.code, refresh_token: parsed.refresh_token }
            : { token: parsed.token }),
        });
        if ("error" in mapped)
          // Revoking something this server does not hold is not an error.
          return path === "/oauth2/revoke"
            ? new Response(null, {
                status: 200,
                headers: {
                  "Cache-Control": "no-store",
                  "Access-Control-Allow-Origin": "*",
                },
              })
            : problem(
                mapped.error,
                mapped.error === "invalid_client" ? 401 : 400,
                mapped.error === "invalid_client" && Boolean(basic),
              );
        parsed.client_id = mapped.clientId;
        delete parsed.client_secret;
      }
      if (await registeredClient(parsed.client_id)) {
        const caller = await auth.api.authenticateAutomationOAuthCaller({
          body: {
            client_id: parsed.client_id!,
            client_secret: parsed.client_secret,
            ...("grant_type" in parsed
              ? { code: parsed.code, refresh_token: parsed.refresh_token }
              : { token: parsed.token }),
          },
        });
        if (caller.authenticated) {
          authenticatedClient = parsed.client_id!;
          await countClient(
            path === "/oauth2/token" ? path : "/oauth2/revoke",
            authenticatedClient,
          );
        }
      }
      headers.delete("cookie");
      headers.delete("content-length");
      headers.set("content-type", "application/x-www-form-urlencoded");
      forwarded = new Request(url, {
        method: "POST",
        headers,
        body: new URLSearchParams(
          Object.entries(parsed).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ).toString(),
      });
    } else return problem("unsupported_operation", 404);
    const exchange = async () => {
      const response = await authenticationHandler(forwarded);
      if (path === "/oauth2/token" && response.ok) {
        const result = z
          .object({ access_token: z.string() })
          .safeParse(await response.clone().json());
        if (!result.success) return problem("invalid_grant");
        // A valid OAuth exchange cannot escape current club/session policy, including refresh.
        await oauthAccess.authenticate(result.data.access_token, false);
      }
      return response;
    };
    // Serialize remembered-consent code issuance and token exchange with that
    // client's grant changes, so revocation cannot race a new code or replacement
    // token. A request that has not proved it comes from the client can be issued
    // neither, so it is answered without the lock and cannot hold it.
    const response =
      authenticatedClient && path !== "/oauth2/revoke"
        ? await withOAuthGrantLock(db, authenticatedClient, exchange)
        : await exchange();
    const resultHeaders = new Headers(response.headers);
    if (path === "/oauth2/authorize" && resultHeaders.has("location")) {
      const redirect = new URL(resultHeaders.get("location")!, config.APP_URL);
      if (
        redirect.origin === new URL(config.APP_URL).origin &&
        redirect.pathname === "/sign-in" &&
        redirect.searchParams.has("error")
      )
        resultHeaders.set(
          "location",
          new URL(
            oauthErrorPath(redirect.searchParams.get("error")),
            config.APP_URL,
          ).href,
        );
    }
    resultHeaders.set("Cache-Control", "no-store, private");
    resultHeaders.set("Pragma", "no-cache");
    // Token and revocation answers go to the app, which may run in a browser.
    if (path !== "/oauth2/authorize")
      resultHeaders.set("Access-Control-Allow-Origin", "*");
    return new Response(response.body, {
      status: response.status,
      headers: resultHeaders,
    });
  } catch (error) {
    const limited =
      error instanceof Error && "status" in error && error.status === 429;
    const disabled =
      error instanceof Error && "status" in error && error.status === 409;
    return problem(
      limited || disabled ? "temporarily_unavailable" : "invalid_request",
      limited ? 429 : disabled ? 409 : 400,
    );
  }
}

export async function oauthServerMetadata() {
  const document = await auth.api.getOAuthServerConfig();
  return Response.json(
    {
      ...document,
      // How an app gets a client ID here: one an administrator made for it, an
      // https address it publishes its own description at, or by registering
      // itself. The last two are limited to recognised apps (known_apps.ts).
      client_id_metadata_document_supported: true,
      registration_endpoint: `${automationIssuer}/oauth2/register`,
      token_endpoint_auth_methods_supported: [
        "none",
        "client_secret_post",
        "client_secret_basic",
      ],
      revocation_endpoint_auth_methods_supported: [
        "none",
        "client_secret_post",
        "client_secret_basic",
      ],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*",
      },
    },
  );
}
