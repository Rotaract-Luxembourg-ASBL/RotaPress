import { createHmac, timingSafeEqual } from "node:crypto";
import {
  VisitorLimitError,
  type Bucket,
  type VisitorLimits,
} from "./visitor_limits";

const sendPath = "/api/auth/email-otp/send-verification-otp";
const verifyPath = "/api/auth/sign-in/email-otp";

/** Without the trusted proxy: per inbox, then for the whole installation. */
export const emailCodeBuckets = {
  send: {
    inbox: [
      { scope: "email-code-send", max: 5, window: 60 },
      { scope: "email-code-send-hour", max: 10, window: 60 * 60 },
    ],
    installation: { scope: "email-code-send-all", max: 30, window: 60 },
  },
  verify: {
    inbox: [{ scope: "email-code-verify", max: 10, window: 60 }],
    installation: { scope: "email-code-verify-all", max: 100, window: 60 },
  },
} satisfies Record<string, { inbox: Bucket[]; installation: Bucket }>;

const deviceCookieName = "rotapress_known_device";
const deviceLifetime = 180 * 24 * 60 * 60;

/**
 * The mailbox that receives an address's mail, for counting only, never for
 * sending: `+tags` and Gmail's dots reach the same inbox.
 */
export function baseMailbox(value: unknown): string {
  if (typeof value !== "string") return "";
  const address = value.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at < 1) return address;
  let local = address.slice(0, at);
  let domain = address.slice(at + 1);
  const tag = local.indexOf("+");
  if (tag > 0) local = local.slice(0, tag);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

function refusal(error: VisitorLimitError, sending: boolean) {
  const message = error.installationWide
    ? "Sign-in is busy right now. Wait a minute, then try again."
    : error.bucket.window > 60
      ? "Too many codes were requested for this email address. Wait up to an hour, then try again."
      : sending
        ? "Too many codes were requested for this email address. Wait a minute, then try again."
        : "Too many sign-in attempts for this email address. Wait a minute, then request a new code.";
  // The same shape as Better Auth's refusals, so the sign-in form shows it.
  return Response.json(
    { code: "RATE_LIMITED", message },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store, private",
        "Retry-After": String(error.bucket.window),
        "X-Retry-After": String(error.bucket.window),
      },
    },
  );
}

/**
 * Email-code limits when the client address is not trustworthy. Every address
 * is counted the same way whether or not an account exists, before Better Auth
 * runs, so neither a refusal nor its timing reveals an account. Bucket names
 * hold a keyed hash of the inbox, never the address or a plain hash of it.
 *
 * After a successful sign-in the browser keeps a signed known-device cookie
 * for that inbox. It skips only the installation-wide caps, so a member can
 * still sign in from their usual browser while someone floods many other
 * addresses; the inbox's own limits still apply. It grants no access.
 */
export class EmailCodeLimits {
  private readonly key: Buffer;

  constructor(
    private readonly limits: VisitorLimits,
    secret: string,
    private readonly secureCookies: boolean,
  ) {
    this.key = createHmac("sha256", secret)
      .update("rotapress:visitor-limits:v1")
      .digest();
  }

  inbox(email: unknown): string {
    return createHmac("sha256", this.key)
      .update(`inbox:${baseMailbox(email)}`)
      .digest("hex");
  }

  async handle(
    request: Request,
    next: () => Promise<Response>,
  ): Promise<Response> {
    const path = new URL(request.url).pathname;
    const rule =
      path === sendPath
        ? emailCodeBuckets.send
        : path === verifyPath
          ? emailCodeBuckets.verify
          : null;
    if (!rule || !this.limits.perTarget) return next();
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => null);
    const inbox = this.inbox(
      body && typeof body === "object" && "email" in body ? body.email : null,
    );
    const known = this.knownDevice(request.headers, inbox);
    try {
      await this.limits.byTarget(
        inbox,
        rule.inbox,
        known ? undefined : rule.installation,
      );
    } catch (error) {
      if (error instanceof VisitorLimitError)
        return refusal(error, path === sendPath);
      throw error;
    }
    const response = await next();
    if (path !== verifyPath || !response.ok) return response;
    const headers = new Headers(response.headers);
    headers.append("Set-Cookie", this.deviceCookie(inbox));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  deviceCookie(inbox: string, issued = Math.floor(Date.now() / 1000)) {
    const value = `${issued}.${this.deviceMac(issued, inbox)}`;
    return `${deviceCookieName}=${value}; Path=/api/auth; Max-Age=${deviceLifetime}; HttpOnly; SameSite=Lax${this.secureCookies ? "; Secure" : ""}`;
  }

  knownDevice(headers: Headers, inbox: string): boolean {
    const match = new RegExp(
      `(?:^|;\\s*)${deviceCookieName}=(\\d{1,12})\\.([A-Za-z0-9_-]{43})(?:;|$)`,
    ).exec(headers.get("cookie") ?? "");
    if (!match) return false;
    const issued = Number(match[1]);
    const age = Math.floor(Date.now() / 1000) - issued;
    if (age < -300 || age > deviceLifetime) return false;
    const expected = Buffer.from(this.deviceMac(issued, inbox));
    const presented = Buffer.from(match[2]!);
    return (
      expected.length === presented.length &&
      timingSafeEqual(expected, presented)
    );
  }

  private deviceMac(issued: number, inbox: string) {
    return createHmac("sha256", this.key)
      .update(`known-device:${issued}:${inbox}`)
      .digest("base64url");
  }
}
