import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { config } from "@/core/config";
import { DomainError } from "@/core/DomainError";
import { referenceUrlSchema } from "../reference_content";
import type { ReferenceTransport } from "../ReferenceWebsiteClient";
import { appForCallback, vendorApps } from "./known_apps";

/**
 * An AI app that names itself instead of using a client ID an administrator
 * made for it. It either publishes a document at an https address and uses
 * that address as its client ID (a Client ID Metadata Document), or registers
 * itself and is handed an ID (Dynamic Client Registration).
 *
 * Neither proves who the app is. What it can do is decided by the callback
 * addresses it may use (known_apps.ts) and by the person who approves it; each
 * approval becomes that person's own connection.
 */
export type AppIdentity = {
  kind: "document" | "registered";
  /** The client ID the app presents. */
  id: string;
  /** The name the app gives itself. Shown, never trusted. */
  name: string;
  redirectUris: string[];
  authentication: "none" | "client_secret_post" | "client_secret_basic";
};

const registeredPrefix = "rpa_";
const secretPrefix = "rps_";
const maxIdentityLength = 1200;

export function appIdentityKind(
  clientId: string | null | undefined,
): AppIdentity["kind"] | null {
  if (!clientId || clientId.length > maxIdentityLength) return null;
  if (clientId.startsWith("https://")) return "document";
  if (clientId.startsWith(registeredPrefix)) return "registered";
  return null;
}

/** Control characters and the marks that reorder or hide text in a name. */
const hidden = (code: number) =>
  code < 0x20 ||
  code === 0x7f ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

const displayName = (value: unknown, fallback: string) => {
  const text =
    typeof value === "string"
      ? [...value.replace(/\s+/g, " ")]
          .filter((character) => !hidden(character.codePointAt(0)!))
          .join("")
          .replace(/ +/g, " ")
          .trim()
      : "";
  return (text.length >= 2 ? text : fallback).slice(0, 80);
};

/* Self-registration, kept in the ID itself. */

const key = (purpose: string) =>
  createHmac("sha256", config.BETTER_AUTH_SECRET)
    .update(`rotapress:oauth-app:${purpose}:v1`)
    .digest();
const sign = (purpose: string, value: string) =>
  createHmac("sha256", key(purpose)).update(value).digest("base64url");
const sameText = (left: string, right: string) => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

const registeredPayload = z.strictObject({
  v: z.literal(1),
  n: z.string().min(2).max(80),
  r: z.array(z.string().min(1).max(300)).min(1).max(5),
  a: z.enum(["none", "post", "basic"]),
  t: z.int().positive(),
});
const methods = {
  none: "none",
  post: "client_secret_post",
  basic: "client_secret_basic",
} as const;

/** What an app may send when it registers itself (RFC 7591). Extra fields are ignored. */
export const appRegistrationInput = z.looseObject({
  redirect_uris: z.array(z.string().min(1).max(300)).min(1).max(5),
  client_name: z.string().max(300).optional(),
  // RFC 7591: an app that says nothing is asking for a secret sent as Basic.
  token_endpoint_auth_method: z
    .enum(["none", "client_secret_post", "client_secret_basic"])
    .default("client_secret_basic"),
  grant_types: z.array(z.string().max(100)).max(10).optional(),
  response_types: z.array(z.string().max(100)).max(10).optional(),
});

/**
 * Hand a self-registering app its ID. Nothing is stored: the ID carries what
 * the app declared, signed by this installation, so registering costs no more
 * than any other refused request and cannot fill the database. It grants
 * nothing until a person approves the app.
 */
export function issueRegisteredApp(input: unknown, now = Date.now()) {
  const parsed = appRegistrationInput.safeParse(input);
  if (!parsed.success)
    throw new DomainError(
      "invalid_client_metadata",
      "Send redirect_uris (one to five) and, optionally, client_name and token_endpoint_auth_method (none, client_secret_post or client_secret_basic).",
      400,
    );
  const redirectUris = [...new Set(parsed.data.redirect_uris)];
  const unknown = redirectUris.find((uri) => !appForCallback(uri));
  if (unknown !== undefined)
    throw new DomainError(
      "invalid_redirect_uri",
      "This server registers only apps that use a callback address on this computer (http://127.0.0.1 or http://localhost) or a documented callback of a well-known AI app. For any other app, an administrator creates the client ID under AI assistants.",
      400,
    );
  if (vendorApps(redirectUris).length > 1)
    throw new DomainError(
      "invalid_redirect_uri",
      "Register each AI app on its own: these callback addresses belong to more than one app.",
      400,
    );
  if (
    (parsed.data.response_types &&
      !parsed.data.response_types.includes("code")) ||
    (parsed.data.grant_types &&
      !parsed.data.grant_types.includes("authorization_code"))
  )
    throw new DomainError(
      "invalid_client_metadata",
      "Only the authorization code flow with PKCE is available.",
      400,
    );
  const issuedAt = Math.floor(now / 1000);
  const method = parsed.data.token_endpoint_auth_method;
  const body = Buffer.from(
    JSON.stringify({
      v: 1,
      n: displayName(parsed.data.client_name, "AI app"),
      r: redirectUris,
      a:
        method === "none"
          ? "none"
          : method === "client_secret_post"
            ? "post"
            : "basic",
      t: issuedAt,
    } satisfies z.input<typeof registeredPayload>),
  ).toString("base64url");
  const id = `${registeredPrefix}${body}.${sign("id", body)}`;
  if (id.length > maxIdentityLength)
    throw new DomainError(
      "invalid_client_metadata",
      "The callback addresses are too long to register.",
      400,
    );
  const identity = readRegisteredApp(id)!;
  return {
    identity,
    issuedAt,
    secret: method === "none" ? undefined : registeredAppSecret(id),
  };
}

/** The app an ID from this installation describes, or null for anything else. */
export function readRegisteredApp(id: string): AppIdentity | null {
  if (appIdentityKind(id) !== "registered") return null;
  const [body, mac, ...rest] = id.slice(registeredPrefix.length).split(".");
  if (!body || !mac || rest.length || !sameText(mac, sign("id", body)))
    return null;
  let payload: z.infer<typeof registeredPayload>;
  try {
    payload = registeredPayload.parse(
      JSON.parse(Buffer.from(body, "base64url").toString("utf8")),
    );
  } catch {
    return null;
  }
  return {
    kind: "registered",
    id,
    name: payload.n,
    redirectUris: payload.r,
    authentication: methods[payload.a],
  };
}

/** A registered app's secret: derived from its ID, so it is never stored either. */
export function registeredAppSecret(id: string) {
  return `${secretPrefix}${sign("secret", id)}`;
}
export function registeredAppSecretMatches(id: string, secret: string) {
  return sameText(secret, registeredAppSecret(id));
}

/* A published document. */

const documentSchema = z.looseObject({
  client_id: z.string().max(maxIdentityLength),
  client_name: z.string().max(300).optional(),
  redirect_uris: z.array(z.string().min(1).max(500)).min(1).max(10),
  token_endpoint_auth_method: z.string().max(60).optional(),
  // ChatGPT's document lists what it can do besides its preferred method.
  token_endpoint_auth_methods_supported: z
    .array(z.string().max(60))
    .max(10)
    .optional(),
});

/** The address form a document client ID must have: public https, with a path. */
export function documentAddress(value: string): URL | null {
  if (
    value.length > 300 ||
    !referenceUrlSchema.safeParse(value).success ||
    /[\\#?]/.test(value)
  )
    return null;
  const url = new URL(value);
  // No dot segments or doubled slashes: the address is compared as text.
  return url.href === value &&
    url.pathname.length > 1 &&
    !url.pathname.includes("//")
    ? url
    : null;
}

/** Read a fetched document. The document must name the address it came from. */
export function documentIdentity(address: string, text: string): AppIdentity {
  const refuse = (message: string) =>
    new DomainError("OAUTH_APP_DOCUMENT_INVALID", message, 400);
  let parsed: z.infer<typeof documentSchema>;
  try {
    parsed = documentSchema.parse(JSON.parse(text));
  } catch {
    throw refuse("The app's client document is not valid.");
  }
  if (parsed.client_id !== address)
    throw refuse("The app's client document names a different address.");
  if ("client_secret" in parsed || "client_secret_expires_at" in parsed)
    throw refuse("The app's client document must not contain a secret.");
  const method = parsed.token_endpoint_auth_method ?? "none";
  if (
    method !== "none" &&
    !parsed.token_endpoint_auth_methods_supported?.includes("none")
  )
    throw refuse(
      "This app signs in with a key or secret. An administrator has to add it by hand.",
    );
  const redirectUris = [...new Set(parsed.redirect_uris)];
  if (vendorApps(redirectUris).length > 1)
    throw refuse(
      "The app's client document lists the callbacks of more than one app.",
    );
  return {
    kind: "document",
    id: address,
    name: displayName(parsed.client_name, new URL(address).hostname),
    redirectUris,
    authentication: "none",
  };
}

type Cached = { until: number; identity?: AppIdentity; error?: DomainError };

/**
 * Fetches client documents. Only a signed-in administrator's request reaches
 * this, the fetch uses the guarded transport (public addresses only, pinned,
 * no redirects, small and short), and results are remembered briefly so a page
 * reload does not fetch again.
 */
export class AppDocuments {
  private readonly cache = new Map<string, Cached>();
  constructor(
    private readonly transport: ReferenceTransport,
    private readonly now: () => number = Date.now,
  ) {}

  async read(address: string): Promise<AppIdentity> {
    if (!documentAddress(address))
      throw new DomainError(
        "OAUTH_APP_DOCUMENT_INVALID",
        "The app's client ID is not a public https address.",
        400,
      );
    const cached = this.cache.get(address);
    if (cached && cached.until > this.now()) {
      if (cached.identity) return cached.identity;
      throw cached.error!;
    }
    let entry: Cached;
    try {
      const response = await this.transport.read(address, 16384);
      if (
        response.status !== 200 ||
        !/^application\/(?:[a-z0-9.+-]+\+)?json(?:;|$)/i.test(response.type)
      )
        throw new DomainError(
          "OAUTH_APP_DOCUMENT_UNAVAILABLE",
          "The app's client document could not be read.",
          400,
        );
      entry = {
        until: this.now() + 300_000,
        identity: documentIdentity(address, response.text),
      };
    } catch (error) {
      entry = {
        until: this.now() + 60_000,
        error:
          error instanceof DomainError
            ? error
            : new DomainError(
                "OAUTH_APP_DOCUMENT_UNAVAILABLE",
                "The app's client document could not be read.",
                400,
              ),
      };
    }
    if (this.cache.size >= 200)
      this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(address, entry);
    if (entry.identity) return entry.identity;
    throw entry.error!;
  }
}
