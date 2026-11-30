import { describe, expect, it } from "vitest";
import { DomainError } from "../../src/core/DomainError";
import {
  authenticationRateRules,
  emailTarget,
  targetQuotas,
  VisitorLimits,
} from "../../src/core/auth/visitor_limits";
import { emailCodeRefusal } from "../../src/core/auth/email_code_limits";

/** The application limiter's fixed-window counting, in memory. */
function memoryLimiter() {
  const counts = new Map<string, number>();
  const calls: [string, string, number, number | undefined][] = [];
  return {
    counts,
    calls,
    async consume(
      scope: string,
      identity: string,
      max: number,
      windowSeconds?: number,
    ) {
      calls.push([scope, identity, max, windowSeconds]);
      const key = `${scope}:${identity}`;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (count > max)
        throw new DomainError(
          "RATE_LIMITED",
          "Too many requests. Please wait a minute.",
          429,
        );
    },
  };
}

const forged = {
  "x-real-ip": "198.51.100.42",
  "x-forwarded-for": "203.0.113.1",
  "cf-connecting-ip": "192.0.2.7",
  forwarded: "for=192.0.2.8",
};

function codeRequest(email: unknown, path = "email-otp/send-verification-otp") {
  return new Request(`http://127.0.0.1:3000/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...forged },
    body: JSON.stringify({ email, type: "sign-in", otp: "123456" }),
  });
}

describe("C15 visitor limits without a trustworthy client address", () => {
  it("keeps Better Auth's per-address rules behind the trusted proxy exactly as before", () => {
    expect(authenticationRateRules("trusted")).toEqual({
      "/email-otp/send-verification-otp": { window: 60, max: 5 },
      "/sign-in/email-otp": { window: 60, max: 10 },
      "/sign-in/social": { window: 60, max: 10 },
      "/callback/google": { window: 60, max: 20 },
    });
  });

  it("gives every library bucket a much larger installation-wide cap than one target's allowance", () => {
    const installation = authenticationRateRules("none");
    for (const path of Object.keys(authenticationRateRules("trusted")))
      expect(installation[path]?.max).toBeGreaterThan(
        authenticationRateRules("trusted")[path]!.max,
      );
    const send = installation["/email-otp/send-verification-otp"]!;
    expect(send.max).toBeGreaterThanOrEqual(5 * targetQuotas.otpSend.max);
    const verify = installation["/sign-in/email-otp"]!;
    expect(verify.max).toBeGreaterThanOrEqual(5 * targetQuotas.otpVerify.max);
    for (const [path, quota] of Object.entries(targetQuotas.oauth))
      expect(installation[path]!.max).toBeGreaterThanOrEqual(5 * quota.max);
    expect(targetQuotas.automationInstallation.max).toBeGreaterThanOrEqual(
      5 * targetQuotas.automationCredential.max,
    );
    // Session reads and sign-out share no small bucket either.
    expect(installation["/get-session"]!.max).toBeGreaterThanOrEqual(600);
    expect(installation["/sign-out"]!.max).toBeGreaterThanOrEqual(600);
  });

  it("behind the trusted proxy counts per edge address, ignores forwarding chains and adds no target buckets", async () => {
    const limiter = memoryLimiter();
    const limits = new VisitorLimits(limiter, "trusted");
    await limits.byAddress(new Headers(forged), "oauth-protocol", {
      max: 120,
      window: 60,
    });
    // The same key the route used before: scope and the edge's X-Real-IP.
    expect(limiter.calls).toEqual([
      ["oauth-protocol", "198.51.100.42", 120, 60],
    ]);
    await limits.byAddress(
      new Headers({ ...forged, "x-real-ip": "198.51.100.42, 203.0.113.1" }),
      "oauth-protocol",
      { max: 120, window: 60 },
    );
    expect(limiter.calls[1]?.[1]).toBe("127.0.0.1");
    await limits.byTarget("email-code-send", "owner@example.test", {
      max: 1,
      window: 60,
    });
    expect(await emailCodeRefusal(limits, codeRequest("a@example.test"))).toBe(
      null,
    );
    expect(limiter.calls).toHaveLength(2);
  });

  it("without the trusted proxy never lets a forwarding header choose a bucket", async () => {
    const limiter = memoryLimiter();
    const limits = new VisitorLimits(limiter, "none");
    await limits.byAddress(new Headers(forged), "oauth-protocol", {
      max: 1,
      window: 60,
    });
    expect(limiter.calls).toEqual([]);
  });

  it("C02 a flood of email codes for one address does not stop another, and refusals read the same for any address", async () => {
    const limiter = memoryLimiter();
    const limits = new VisitorLimits(limiter, "none");
    for (let index = 0; index < targetQuotas.otpSend.max; index += 1)
      expect(
        await emailCodeRefusal(limits, codeRequest("owner@example.test")),
      ).toBe(null);
    // Case and surrounding spaces do not open another bucket for the same inbox.
    const refused = await emailCodeRefusal(
      limits,
      codeRequest(" Owner@Example.TEST "),
    );
    expect(refused?.status).toBe(429);
    expect(refused?.headers.get("cache-control")).toBe("no-store, private");
    expect(refused?.headers.get("retry-after")).toBe("60");
    const body = await refused?.json();
    expect(body).toEqual({
      code: "RATE_LIMITED",
      message:
        "Too many codes were requested for this email address. Wait a minute, then try again.",
    });
    expect(
      await emailCodeRefusal(limits, codeRequest("member@example.test")),
    ).toBe(null);
    // Another address exhausted the same way gets the identical refusal.
    for (let index = 0; index < targetQuotas.otpSend.max; index += 1)
      await emailCodeRefusal(limits, codeRequest("unknown@example.test"));
    const other = await emailCodeRefusal(
      limits,
      codeRequest("unknown@example.test"),
    );
    expect(other?.status).toBe(429);
    expect(await other?.json()).toEqual(body);
    // Verification has its own bucket for the address.
    expect(
      await emailCodeRefusal(
        limits,
        codeRequest("owner@example.test", "sign-in/email-otp"),
      ),
    ).toBe(null);
    expect(
      limiter.calls.every(([, identity]) => !identity.includes("198.51.100")),
    ).toBe(true);
  });

  it("C14 one flooded credential does not use up the installation-wide cap, which still holds", async () => {
    const limiter = memoryLimiter();
    const limits = new VisitorLimits(limiter, "none");
    const quota = { max: 3, window: 60 };
    const installation = { max: 5, window: 60 };
    for (let index = 0; index < 10; index += 1)
      await limits
        .byTarget("automation-auth-credential", "flood", quota, installation)
        .catch(() => undefined);
    // Refused target requests never reached the shared cap.
    expect(
      limiter.counts.get("automation-auth-credential-all:installation"),
    ).toBe(quota.max);
    await limits.byTarget(
      "automation-auth-credential",
      "a",
      quota,
      installation,
    );
    await limits.byTarget(
      "automation-auth-credential",
      "b",
      quota,
      installation,
    );
    await expect(
      limits.byTarget("automation-auth-credential", "c", quota, installation),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
  });

  it("normalizes only text email addresses", () => {
    expect(emailTarget("  Owner@Example.Test")).toBe("owner@example.test");
    expect(emailTarget(["owner@example.test"])).toBe("");
    expect(emailTarget(undefined)).toBe("");
  });
});
