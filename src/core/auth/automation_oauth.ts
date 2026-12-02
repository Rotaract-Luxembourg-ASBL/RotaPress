import "server-only";
import {
  getOAuthProviderApi,
  getOAuthProviderState,
  type OAuthOptions,
} from "@better-auth/oauth-provider";
import { createAuthEndpoint } from "better-auth/api";
import { z } from "zod";
import { config } from "@/core/config";
import { scopeDefinitions } from "../authorization/automation_scopes";

export const automationResource = new URL("/api/mcp", config.APP_URL).href;
export const automationIssuer = new URL("/api/auth", config.APP_URL).href;
export const oauthOptions: OAuthOptions<string[]> = {
  loginPage: "/api/automation/oauth/sign-in",
  consentPage: "/oauth/consent",
  disableJwtPlugin: true,
  scopes: [...Object.keys(scopeDefinitions), "offline_access"],
  resources: [
    {
      identifier: automationResource,
      name: "RotaPress AI & API",
      allowedScopes: [...Object.keys(scopeDefinitions), "offline_access"],
    },
  ],
  // Refresh this application's resource catalogue when new actions are added.
  // Merge preserves unconfigured resource policy and never changes client grants.
  resourceSeedMode: "merge",
  grantTypes: ["authorization_code", "refresh_token"],
  enforcePerClientResources: true,
  clientRegistrationDefaultResources: [automationResource],
  allowDynamicClientRegistration: false,
  allowUnauthenticatedClientRegistration: false,
  accessTokenExpiresIn: 300,
  // Renewal follows the current staff session instead of forcing daily consent.
  refreshTokenExpiresIn: 60 * 60 * 24 * 7,
  // The provider returns the same encrypted response for a matching short retry.
  refreshTokenReuseInterval: 10,
  codeExpiresIn: 120,
  storeTokens: "hashed",
  prefix: { opaqueAccessToken: "rpo_", refreshToken: "rpr_" },
};

function parseJson(value: string | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

type ProviderContext = Parameters<typeof getOAuthProviderApi>[0];
const grantInput = {
  code: z.string().min(1).max(500).optional(),
  refresh_token: z.string().min(1).max(500).optional(),
  token: z.string().min(1).max(500).optional(),
};

/**
 * The client an authorization code, refresh token or access token of this
 * server was issued to, or null. Only the stored hash is compared; nothing is
 * spent or changed.
 */
async function grantClientId(
  ctx: ProviderContext,
  grant: { code?: string; refresh_token?: string; token?: string },
): Promise<string | null> {
  const api = getOAuthProviderApi(ctx, oauthOptions);
  if (grant.code) {
    const row = await ctx.context.adapter.findOne<{ value: string }>({
      model: "verification",
      where: [
        {
          field: "identifier",
          value: await api.hashToken(grant.code, "authorization_code"),
        },
      ],
    });
    const issued = z
      .object({ query: z.object({ client_id: z.string() }) })
      .safeParse(parseJson(row?.value));
    return issued.success ? issued.data.query.client_id : null;
  }
  const stored = async (
    model: "oauthRefreshToken" | "oauthAccessToken",
    value: string,
    prefix: string,
  ) => {
    if (!value.startsWith(prefix)) return null;
    const row = await ctx.context.adapter.findOne<{ clientId: string }>({
      model,
      where: [
        {
          field: "token",
          value: await api.hashToken(
            value.slice(prefix.length),
            model === "oauthRefreshToken" ? "refresh_token" : "access_token",
          ),
        },
      ],
    });
    return row?.clientId ?? null;
  };
  for (const value of [grant.refresh_token, grant.token]) {
    if (!value) continue;
    const owner =
      (await stored(
        "oauthRefreshToken",
        value,
        oauthOptions.prefix?.refreshToken ?? "",
      )) ??
      (await stored(
        "oauthAccessToken",
        value,
        oauthOptions.prefix?.opaqueAccessToken ?? "",
      ));
    if (owner) return owner;
  }
  return null;
}

/** Library-owned validation in process; these helpers are never HTTP endpoints. */
export function automationOAuthValidation() {
  return {
    id: "rotapress-oauth-validation",
    endpoints: {
      validateAutomationOAuthToken: createAuthEndpoint(
        "/rotapress-oauth/validate",
        {
          method: "POST",
          body: z.object({ token: z.string().max(256) }),
          metadata: { SERVER_ONLY: true },
        },
        async (ctx) =>
          getOAuthProviderApi(ctx, oauthOptions).requireActiveAccessToken(
            ctx.body.token,
          ),
      ),
      /**
       * Whether the caller of a token or revocation request is the client it
       * names. A confidential client proves it with its secret. A public client
       * has none, so it proves it with a grant this server issued to it: the
       * authorization code, refresh token or access token it presents. The
       * answer only decides what is counted and locked for that client; the
       * provider still validates the whole request itself.
       */
      authenticateAutomationOAuthCaller: createAuthEndpoint(
        "/rotapress-oauth/caller",
        {
          method: "POST",
          body: z.object({
            client_id: z.string().min(1).max(200),
            client_secret: z.string().min(1).max(300).optional(),
            ...grantInput,
          }),
          metadata: { SERVER_ONLY: true },
        },
        async (ctx) => {
          const api = getOAuthProviderApi(ctx, oauthOptions);
          const { client_id, client_secret, code, refresh_token, token } =
            ctx.body;
          const client = await api.getClient(client_id);
          if (!client || client.disabled) return { authenticated: false };
          if (client.tokenEndpointAuthMethod !== "none") {
            if (!client_secret) return { authenticated: false };
            try {
              await api.authenticateClient();
              return { authenticated: true };
            } catch {
              return { authenticated: false };
            }
          }
          return {
            authenticated:
              (await grantClientId(ctx, { code, refresh_token, token })) ===
              client_id,
          };
        },
      ),
      /**
       * Which connection a presented grant belongs to. An app that named
       * itself presents its own client ID; its grants are held by the
       * connection of the person who approved it (app_requests.ts).
       */
      resolveAutomationOAuthGrant: createAuthEndpoint(
        "/rotapress-oauth/grant",
        {
          method: "POST",
          body: z.object(grantInput),
          metadata: { SERVER_ONLY: true },
        },
        async (ctx) => ({ clientId: await grantClientId(ctx, ctx.body) }),
      ),
      readAutomationOAuthRequest: createAuthEndpoint(
        "/rotapress-oauth/request",
        {
          method: "POST",
          body: z.object({ oauth_query: z.string().max(6000) }),
          metadata: { SERVER_ONLY: true },
        },
        async () => ({ query: (await getOAuthProviderState())?.query ?? "" }),
      ),
    },
  };
}
