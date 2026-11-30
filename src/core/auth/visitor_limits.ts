import type { RequestLimiter } from "@/core/RequestLimiter";
import { authenticationAddress } from "./request_address";

export type ProxyMode = "none" | "trusted";
export type Quota = { max: number; window: number };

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
 * the whole club, which one visitor could use up for everyone. Instead each target
 * a request names (an email address, an OAuth client, a credential) gets its own
 * bucket, and a much larger installation-wide cap bounds the total.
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
 * each of its buckets is installation-wide: these are the caps for the whole
 * club. Per-target buckets checked before Better Auth (`targetQuotas`) keep one
 * email address or OAuth client from using up a cap.
 */
const installationRules = {
  "/email-otp/send-verification-otp": { window: 60, max: 30 },
  "/sign-in/email-otp": { window: 60, max: 100 },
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

/**
 * Per-target allowances, used only without the trusted proxy: each target gets
 * the allowance each address gets behind it. Windows stay at one minute because
 * the application limiter shares Better Auth's rate-limit table, which deletes
 * rows older than its longest window (one minute) whenever a window resets.
 */
export const targetQuotas = {
  // Each code allows three guesses; this bounds guessing for one account and
  // the codes one inbox receives, whatever the number of senders.
  otpSend: { window: 60, max: 5 },
  otpVerify: { window: 60, max: 10 },
  oauth: {
    "/oauth2/authorize": { window: 60, max: 30 },
    "/oauth2/token": { window: 60, max: 20 },
    "/oauth2/revoke": { window: 60, max: 30 },
  },
  automationCredential: { window: 60, max: 240 },
  automationInstallation: { window: 60, max: 2400 },
} as const;

/** Better Auth compares lowercase addresses; never count variants separately. */
export function emailTarget(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export class VisitorLimits {
  constructor(
    private readonly limiter: Pick<RequestLimiter, "consume">,
    private readonly proxy: ProxyMode,
  ) {}

  /** Behind the trusted proxy: one bucket per client address. Otherwise nothing. */
  async byAddress(headers: Headers, scope: string, quota: Quota) {
    if (this.proxy !== "trusted") return;
    await this.limiter.consume(
      scope,
      authenticationAddress(headers, this.proxy),
      quota.max,
      quota.window,
    );
  }

  /**
   * Without the trusted proxy: one bucket per target, then the optional
   * installation-wide cap. The target bucket comes first, so requests it refuses
   * never count against the cap that every other visitor shares.
   */
  async byTarget(
    scope: string,
    target: string,
    quota: Quota,
    installation?: Quota,
  ) {
    if (this.proxy === "trusted") return;
    await this.limiter.consume(scope, target, quota.max, quota.window);
    if (installation)
      await this.limiter.consume(
        `${scope}-all`,
        "installation",
        installation.max,
        installation.window,
      );
  }
}
