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
 * the whole club. Instead each target a request names (an inbox, a registered
 * OAuth client) gets its own buckets, under a larger cap for the installation.
 * Keys an attacker can invent freely (unknown OAuth clients, invalid credentials)
 * share one small bucket, so they cannot use up what genuine targets rely on.
 * One visitor can still fill an installation-wide cap by spreading requests over
 * many inboxes; that remaining case needs host- or CDN-level abuse protection.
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
 * buckets for those paths are only a backstop.
 */
const installationRules = {
  "/email-otp/send-verification-otp": { window: 60, max: 120 },
  "/sign-in/email-otp": { window: 60, max: 300 },
  "/sign-in/social": { window: 60, max: 60 },
  "/callback/google": { window: 60, max: 120 },
  "/get-session": { window: 60, max: 600 },
  "/sign-out": { window: 60, max: 600 },
  "/oauth2/authorize": { window: 60, max: 300 },
  "/oauth2/token": { window: 60, max: 200 },
  "/oauth2/revoke": { window: 60, max: 300 },
} as const satisfies Record<string, Quota>;

/** Better Auth `rateLimit.customRules` for this installation's proxy mode. */
export function authenticationRateRules(
  proxy: ProxyMode,
): Record<string, Quota> {
  return proxy === "trusted"
    ? { ...perAddressRules }
    : { ...installationRules };
}

/** Without the trusted proxy: what a registered OAuth client gets per step. */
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

/** Without the trusted proxy: every refused automation credential, together. */
export const invalidAutomationCredentials: Bucket = {
  scope: "automation-auth-invalid",
  window: 60,
  max: 240,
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
