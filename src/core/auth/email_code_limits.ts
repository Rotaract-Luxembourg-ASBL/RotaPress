import { DomainError } from "@/core/DomainError";
import {
  emailTarget,
  targetQuotas,
  type Quota,
  type VisitorLimits,
} from "./visitor_limits";

const emailCodePaths: Record<
  string,
  { scope: string; quota: Quota; message: string }
> = {
  "/api/auth/email-otp/send-verification-otp": {
    scope: "email-code-send",
    quota: targetQuotas.otpSend,
    message:
      "Too many codes were requested for this email address. Wait a minute, then try again.",
  },
  "/api/auth/sign-in/email-otp": {
    scope: "email-code-verify",
    quota: targetQuotas.otpVerify,
    message:
      "Too many sign-in attempts for this email address. Wait a minute, then request a new code.",
  },
};

/**
 * Counts an email-code request against the address it names, before Better Auth
 * runs, when the client address is not trustworthy. Every address is counted the
 * same way whether or not an account exists, so neither the refusal nor its
 * timing tells a visitor anything about accounts. Returns the refusal, if any.
 */
export async function emailCodeRefusal(
  limits: VisitorLimits,
  request: Request,
): Promise<Response | null> {
  const rule = emailCodePaths[new URL(request.url).pathname];
  if (!rule) return null;
  const body: unknown = await request
    .clone()
    .json()
    .catch(() => null);
  const email =
    body && typeof body === "object" && "email" in body ? body.email : null;
  try {
    await limits.byTarget(rule.scope, emailTarget(email), rule.quota);
    return null;
  } catch (error) {
    if (!(error instanceof DomainError) || error.code !== "RATE_LIMITED")
      throw error;
    // The same shape as Better Auth's refusals, so the sign-in form shows it.
    return Response.json(
      { code: "RATE_LIMITED", message: rule.message },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store, private",
          "Retry-After": String(rule.quota.window),
          "X-Retry-After": String(rule.quota.window),
        },
      },
    );
  }
}
