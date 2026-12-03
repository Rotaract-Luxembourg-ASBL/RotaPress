import { z } from "zod";
import {
  automationScopeSchema,
  connectionInput,
  scopeDefinitions,
} from "../scopes";
import { storedSourceRulesSchema } from "../source_rules";
import { loopbackCallback } from "./known_apps";

export const oauthClientInput = z.strictObject({
  name: z.string().trim().min(2).max(80),
  redirectUris: z.array(z.url().max(1000)).min(1).max(5),
  scopes: z
    .array(automationScopeSchema)
    .min(1)
    .max(Object.keys(scopeDefinitions).length),
  sourceOrigins: connectionInput.shape.sourceOrigins,
  authentication: z
    .enum(["client_secret_post", "none"])
    .default("client_secret_post"),
});
export const oauthClientMetadata = z.preprocess(
  (input) => {
    if (typeof input !== "string") return input;
    try {
      return JSON.parse(input) as unknown;
    } catch {
      return null;
    }
  },
  z.strictObject({
    purpose: z.literal("rotapress-oauth-v1"),
    organizationId: z.uuid(),
    sourceOrigins: storedSourceRulesSchema,
    permissionsRevision: z.uuid().optional(),
    // A connection made for an app that named itself (app_identity.ts): the
    // client ID that app presents. The row's own client ID stays internal.
    app: z
      .strictObject({
        kind: z.enum(["document", "registered"]),
        id: z.string().min(1).max(1200),
      })
      .optional(),
    // Set while such a connection has never been approved. It is not listed,
    // does not count towards the person's limit and is removed if abandoned.
    pending: z.iso.datetime().optional(),
  }),
);
export const oauthPermissionsInput = z.strictObject({
  clientId: z.string().min(1).max(200),
  expectedRevision: z.string().min(1).max(100),
  scopes: oauthClientInput.shape.scopes,
  sourceOrigins: oauthClientInput.shape.sourceOrigins,
});
export const oauthDisconnectInput = z.strictObject({
  clientId: z.string().min(1).max(200),
  action: z.enum(["revoke", "remove"]),
  expectedRevision: z.string().min(1).max(100),
  confirmed: z.literal(true),
});
export const oauthConsentInput = z.strictObject({
  oauth_query: z.string().min(1).max(6000),
  expectedRevision: z.string().min(1).max(100).default("initial"),
  accept: z.boolean(),
  scopes: z
    .array(z.union([automationScopeSchema, z.literal("offline_access")]))
    .max(Object.keys(scopeDefinitions).length + 1),
});
export const oauthReviewInput = oauthConsentInput.pick({
  oauth_query: true,
  expectedRevision: true,
});

/**
 * Exact https callbacks, or an http callback on the person's own computer
 * (RFC 8252): desktop and command-line apps listen there, on any free port.
 */
export function validOAuthRedirect(value: string): boolean {
  if (!URL.canParse(value) || value.includes("\\")) return false;
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !url.hash &&
    !value.includes("#") &&
    !url.search &&
    !url.hostname.includes("*") &&
    ((url.protocol === "https:" &&
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) ||
      loopbackCallback(value))
  );
}

/**
 * Added to an authorization request that named no action its connection
 * allows. The provider signs it into the review page's request, which then
 * ticks reading only. Anyone may add it to a link; it can only tick less.
 */
export const unnamedActionsParameter = "rp_actions";

export function oauthScopeList(value: string): string[] {
  return [...new Set(value.split(/\s+/).filter(Boolean))];
}
