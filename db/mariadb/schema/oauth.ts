import {
  boolean,
  index,
  int,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { session, user } from "./auth";
import {
  authJson,
  emptyJsonArray,
  freeText,
  identifier,
  instant,
} from "./columns";

/*
 * Better Auth OAuth Provider 1.7.7 owns these records and token hashing; mirrors
 * db/schema/oauth.ts. PostgreSQL text[] and jsonb fields use authJson, which matches
 * the serialization Better Auth's MySQL adapter performs. Resource identifiers are
 * URLs: 512 characters keeps the client/resource unique pair within InnoDB's key limit.
 */

const strings = (name: string) => authJson(name).$type<string[]>();
const resourceIdentifier = (name: string) => varchar(name, { length: 512 });

export const oauthClient = mysqlTable(
  "oauth_client",
  {
    id: identifier("id").primaryKey(),
    clientId: identifier("client_id").notNull().unique(),
    clientSecret: freeText("client_secret"),
    clientDiscoveryId: freeText("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: freeText("subject_type"),
    scopes: strings("scopes"),
    clientCredentialsScopes: strings("client_credentials_scopes").default(
      emptyJsonArray,
    ),
    userId: identifier("user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    createdAt: instant("created_at"),
    updatedAt: instant("updated_at"),
    name: freeText("name"),
    uri: freeText("uri"),
    icon: freeText("icon"),
    contacts: strings("contacts"),
    tos: freeText("tos"),
    policy: freeText("policy"),
    softwareId: freeText("software_id"),
    softwareVersion: freeText("software_version"),
    softwareStatement: freeText("software_statement"),
    redirectUris: strings("redirect_uris").notNull(),
    postLogoutRedirectUris: strings("post_logout_redirect_uris"),
    backchannelLogoutUri: freeText("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean(
      "backchannel_logout_session_required",
    ),
    tokenEndpointAuthMethod: freeText("token_endpoint_auth_method"),
    applicationType: freeText("application_type"),
    jwks: freeText("jwks"),
    jwksUri: freeText("jwks_uri"),
    grantTypes: strings("grant_types"),
    responseTypes: strings("response_types"),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    referenceId: freeText("reference_id"),
    metadata: authJson("metadata"),
  },
  (table) => [index("oauth_client_user_idx").on(table.userId)],
);

export const oauthResource = mysqlTable("oauth_resource", {
  id: identifier("id").primaryKey(),
  identifier: resourceIdentifier("identifier").notNull().unique(),
  name: freeText("name").notNull(),
  accessTokenTtl: int("access_token_ttl"),
  refreshTokenTtl: int("refresh_token_ttl"),
  signingAlgorithm: freeText("signing_algorithm"),
  signingKeyId: freeText("signing_key_id"),
  allowedScopes: strings("allowed_scopes"),
  customClaims: authJson("custom_claims"),
  dpopBoundAccessTokensRequired: boolean(
    "dpop_bound_access_tokens_required",
  ).default(false),
  disabled: boolean("disabled").default(false),
  createdAt: instant("created_at"),
  updatedAt: instant("updated_at"),
  policyVersion: int("policy_version").default(1),
  metadata: authJson("metadata"),
});

export const oauthClientResource = mysqlTable(
  "oauth_client_resource",
  {
    id: identifier("id").primaryKey(),
    clientId: identifier("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: resourceIdentifier("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: authJson("metadata"),
    createdAt: instant("created_at"),
  },
  (table) => [
    index("oauth_client_resource_client_idx").on(table.clientId),
    index("oauth_client_resource_resource_idx").on(table.resourceId),
    uniqueIndex("oauth_client_resource_pair_idx").on(
      table.clientId,
      table.resourceId,
    ),
  ],
);

export const oauthRefreshToken = mysqlTable(
  "oauth_refresh_token",
  {
    id: identifier("id").primaryKey(),
    token: identifier("token").notNull().unique(),
    clientId: identifier("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: identifier("session_id").references(() => session.id, {
      onDelete: "set null",
    }),
    userId: identifier("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: freeText("reference_id"),
    authorizationCodeId: identifier("authorization_code_id"),
    resources: strings("resources"),
    requestedUserInfoClaims: strings("requested_user_info_claims"),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
    revoked: instant("revoked"),
    rotatedAt: instant("rotated_at"),
    rotationReplayResponse: freeText("rotation_replay_response"),
    rotationReplayExpiresAt: instant("rotation_replay_expires_at"),
    authTime: instant("auth_time"),
    confirmation: authJson("confirmation"),
    scopes: strings("scopes").notNull(),
  },
  (table) => [
    index("oauth_refresh_client_idx").on(table.clientId),
    index("oauth_refresh_session_idx").on(table.sessionId),
    index("oauth_refresh_user_idx").on(table.userId),
    index("oauth_refresh_code_idx").on(table.authorizationCodeId),
  ],
);

export const oauthAccessToken = mysqlTable(
  "oauth_access_token",
  {
    id: identifier("id").primaryKey(),
    token: identifier("token").notNull().unique(),
    clientId: identifier("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: identifier("session_id").references(() => session.id, {
      onDelete: "set null",
    }),
    userId: identifier("user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    referenceId: freeText("reference_id"),
    authorizationCodeId: identifier("authorization_code_id"),
    resources: strings("resources"),
    requestedUserInfoClaims: strings("requested_user_info_claims"),
    refreshId: identifier("refresh_id").references(() => oauthRefreshToken.id, {
      onDelete: "cascade",
    }),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull(),
    revoked: instant("revoked"),
    confirmation: authJson("confirmation"),
    scopes: strings("scopes").notNull(),
  },
  (table) => [
    index("oauth_access_client_idx").on(table.clientId),
    index("oauth_access_session_idx").on(table.sessionId),
    index("oauth_access_user_idx").on(table.userId),
    index("oauth_access_code_idx").on(table.authorizationCodeId),
    index("oauth_access_refresh_idx").on(table.refreshId),
  ],
);

export const oauthConsent = mysqlTable(
  "oauth_consent",
  {
    id: identifier("id").primaryKey(),
    clientId: identifier("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: identifier("user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
    referenceId: freeText("reference_id"),
    resources: strings("resources"),
    requestedUserInfoClaims: strings("requested_user_info_claims"),
    scopes: strings("scopes").notNull(),
    createdAt: instant("created_at").notNull(),
    updatedAt: instant("updated_at").notNull(),
  },
  (table) => [
    index("oauth_consent_client_idx").on(table.clientId),
    index("oauth_consent_user_idx").on(table.userId),
  ],
);

export const oauthClientAssertion = mysqlTable("oauth_client_assertion", {
  id: identifier("id").primaryKey(),
  expiresAt: instant("expires_at").notNull(),
});
