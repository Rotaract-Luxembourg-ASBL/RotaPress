import type { RequestLimiter } from "@/core/RequestLimiter";
import { DomainError } from "@/core/DomainError";
import { authenticationAddress } from "./request_address";

export type ProxyMode = "none" | "trusted";
export type Quota = { max: number; window: number };
export type Bucket = Quota & { scope: string };

/*
 * Limits for visitors who are not signed in: sign-in, OAuth protocol requests and
 * automation credentials.
 *
 * Behind the trusted proxy (`ROTAPRESS_PROXY=trusted`), the edge overwrites
 * X-Real-IP, so each client address has its own buckets. Nothing here changes that.
 *
 * Without it (`none`, for example shared hosting) the application cannot learn the
 * visitor's address and never trusts browser forwarding headers, so every request
 * arrives from the same address. A per-address bucket would then be one bucket for
 * the whole club. Instead each inbox a request names gets its own buckets, under
 * a larger cap for the installation.
 *
 * OAuth clients and automation credentials are never counted by what a request
 * merely names: a client id is public, so anyone could hold a real client at 429.
 * An OAuth client is counted once the caller has proved who it is (oauth/http.ts),
 * a valid credential keeps its own limits, and a refused one keeps its answer.
 * Unregistered OAuth client ids share one small bucket. One visitor can still
 * fill an installation-wide cap while a flood lasts (email codes from new
 * browsers, Google sign-in); that remaining case needs host- or CDN-level abuse
 * protection.
 */

/** Better Auth's per-address rules behind the trusted proxy, unchanged. */
const perAddressRules = {
  "/email-otp/send-verification-otp": { window: 60, max: 5 },
  "/sign-in/email-otp": { window: 60, max: 10 },
  "/sign-in/social": { window: 60, max: 10 },
  "/callback/google": { window: 60, max: 20 },
} as const satisfies Record<string, Quota>;

/**
 * Without the trusted proxy Better Auth sees one address for every visitor, so
 * each of its buckets is installation-wide. Email codes have their caps in the
 * application (email_code_limits.ts), which checks them first; the library's
 * buckets for those paths are only a backstop. The OAuth protocol paths have no
 * library bucket there (`false`): it counts callers before they are
 * authenticated, so anyone could fill it and stop every AI app's sign-in and
 * token renewal. oauth/http.ts counts those requests per authenticated client.
 */
const installationRules = {
  "/email-otp/send-verification-otp": { window: 60, max: 120 },
  "/sign-in/email-otp": { window: 60, max: 300 },
  "/sign-in/social": { window: 60, max: 60 },
  "/callback/google": { window: 60, max: 120 },
  "/get-session": { window: 60, max: 600 },
  "/sign-out": { window: 60, max: 600 },
  "/oauth2/authorize": false,
  "/oauth2/token": false,
  "/oauth2/revoke": false,
} as const satisfies Record<string, Quota | false>;

/** Better Auth `rateLimit.customRules` for this installation's proxy mode. */
export function authenticationRateRules(
  proxy: ProxyMode,
): Record<string, Quota | false> {
  return proxy === "trusted"
    ? { ...perAddressRules }
    : { ...installationRules };
}

/**
 * What one OAuth client gets per protocol step, in either proxy mode. Counted
 * only after the caller is authenticated: the signed-in owner at authorization,
 * the client's secret or a grant it was issued at the token and revocation
 * endpoints. A request that only names a client id is never counted against it.
 */
export const oauthClientBuckets = {
  "/oauth2/authorize": { scope: "oauth-client:authorize", window: 60, max: 30 },
  "/oauth2/token": { scope: "oauth-client:token", window: 60, max: 20 },
  "/oauth2/revoke": { scope: "oauth-client:revoke", window: 60, max: 30 },
} as const satisfies Record<string, Bucket>;

/** Without the trusted proxy: every unregistered client id, together. */
export const unknownOAuthClients: Bucket = {
  scope: "oauth-unknown-client",
  window: 60,
  max: 30,
};

/** A refusal that names the bucket, so callers can say how long to wait. */
export class VisitorLimitError extends DomainError {
  constructor(
    readonly bucket: Bucket,
    readonly installationWide: boolean,
  ) {
    super("RATE_LIMITED", "Too many requests. Please wait a minute.", 429);
  }
}

export class VisitorLimits {
  constructor(
    private readonly limiter: Pick<RequestLimiter, "consume" | "full">,
    private readonly proxy: ProxyMode,
  ) {}

  /** Whether limits count per target (no trusted client address). */
  get perTarget(): boolean {
    return this.proxy !== "trusted";
  }

  /** Behind the trusted proxy: one bucket per client address. Otherwise nothing. */
  async byAddress(headers: Headers, bucket: Bucket) {
    if (this.perTarget) return;
    await this.count(bucket, authenticationAddress(headers, this.proxy), false);
  }

  /**
   * Without the trusted proxy: the target's buckets, then the optional
   * installation-wide cap. A full cap refuses before any target row is written,
   * and a refused target never counts against the cap other visitors share.
   */
  async byTarget(target: string, buckets: Bucket[], installation?: Bucket) {
    if (!this.perTarget) return;
    if (
      installation &&
      (await this.limiter.full(
        installation.scope,
        "installation",
        installation.max,
        installation.window,
      ))
    )
      throw new VisitorLimitError(installation, true);
    for (const bucket of buckets) await this.count(bucket, target, false);
    if (installation) await this.count(installation, "installation", true);
  }

  /** Without the trusted proxy: one bucket for the whole installation. */
  async byInstallation(bucket: Bucket) {
    if (!this.perTarget) return;
    await this.count(bucket, "installation", true);
  }

  private async count(bucket: Bucket, identity: string, shared: boolean) {
    try {
      await this.limiter.consume(
        bucket.scope,
        identity,
        bucket.max,
        bucket.window,
      );
    } catch (error) {
      if (error instanceof DomainError && error.code === "RATE_LIMITED")
        throw new VisitorLimitError(bucket, shared);
      throw error;
    }
  }
}
