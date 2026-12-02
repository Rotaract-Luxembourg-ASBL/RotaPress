import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError } from "../../src/core/DomainError";
import {
  authenticationRateRules,
  oauthClientBuckets,
  unknownOAuthClients,
  VisitorLimits,
} from "../../src/core/auth/visitor_limits";
import {
  baseMailbox,
  emailCodeBuckets,
  EmailCodeLimits,
} from "../../src/core/auth/email_code_limits";
import { emailCodePolicy } from "../../src/core/auth/email_code_policy";

/** The application limiter's counting, in memory (one window per test). */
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
    async full(scope: string, identity: string, max: number) {
      return (counts.get(`${scope}:${identity}`) ?? 0) >= max;
    },
  };
}

const forged = {
  "x-real-ip": "198.51.100.42",
  "x-forwarded-for": "203.0.113.1",
  "cf-connecting-ip": "192.0.2.7",
  forwarded: "for=192.0.2.8",
};
const secret = "synthetic-authentication-key-00000000000000";
const sendPath = "email-otp/send-verification-otp";
const verifyPath = "sign-in/email-otp";

function codeRequest(email: unknown, path: string, cookie?: string) {
  return new Request(`http://127.0.0.1:3000/api/auth/${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...forged,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify({ email, type: "sign-in", otp: "12345678" }),
  });
}

function emailLimits(proxy: "none" | "trusted" = "none") {
  const limiter = memoryLimiter();
  const codes = new EmailCodeLimits(
    new VisitorLimits(limiter, proxy),
    secret,
    true,
  );
  let reached = 0;
  // Better Auth's answer: success, or a refused code (wrong, expired, used up).
  let answer = 200;
  const next = async () => {
    reached += 1;
    return answer === 200
      ? Response.json({ success: true })
      : Response.json({ code: "INVALID_OTP" }, { status: answer });
  };
  return {
    limiter,
    codes,
    reached: () => reached,
    answerWith: (status: number) => {
      answer = status;
    },
    send: (email: unknown, cookie?: string) =>
      codes.handle(codeRequest(email, sendPath, cookie), next),
    verify: (email: unknown, cookie?: string) =>
      codes.handle(codeRequest(email, verifyPath, cookie), next),
  };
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

  it("sizes the shared caps above what one target can use, and has none an anonymous caller could fill for OAuth", () => {
    const library = authenticationRateRules("none");
    const cap = (path: string) => {
      const rule = library[path];
      if (!rule) throw new Error(`No shared cap for ${path}.`);
      return rule.max;
    };
    const trusted = authenticationRateRules("trusted");
    for (const [path, rule] of Object.entries(trusted))
      expect(cap(path)).toBeGreaterThan(rule ? rule.max : 0);
    // The application's email caps come first; the library's are a backstop.
    expect(cap("/email-otp/send-verification-otp")).toBeGreaterThan(
      emailCodeBuckets.send.installation.max,
    );
    expect(cap("/sign-in/email-otp")).toBeGreaterThan(
      emailCodeBuckets.verify.installation.max,
    );
    // A shared bucket in front of the OAuth endpoints counts callers nobody has
    // authenticated, so one visitor could stop every AI app. There is none: each
    // client is counted by itself once its caller is authenticated.
    for (const path of Object.keys(oauthClientBuckets))
      expect(library[path]).toBe(false);
    expect(unknownOAuthClients.max).toBeGreaterThan(0);
    expect(cap("/get-session")).toBeGreaterThanOrEqual(600);
    expect(cap("/sign-out")).toBeGreaterThanOrEqual(600);
  });

  it("C02 keeps guessing codes across accounts well below the former shared-bucket level", () => {
    const perMinute = (verify: number, send: number) =>
      Math.min(verify, emailCodePolicy.attempts * send);
    const daily = (guesses: number, length: number) =>
      (guesses * 24 * 60) / 10 ** length;
    // Before: six digits behind one shared bucket of 10 verifications a minute.
    const before = daily(perMinute(10, 5), 6);
    const now = daily(
      perMinute(
        emailCodeBuckets.verify.installation.max,
        emailCodeBuckets.send.installation.max,
      ),
      emailCodePolicy.length,
    );
    expect(before).toBeCloseTo(0.0144, 4);
    expect(now).toBeLessThan(before / 10);
    // One account: three guesses per code, ten codes an hour.
    const hourlyCodes = emailCodeBuckets.send.inbox.find(
      (bucket) => bucket.window === 3600,
    )!.max;
    expect(
      (24 * emailCodePolicy.attempts * hourlyCodes) /
        10 ** emailCodePolicy.length,
    ).toBeLessThan(1e-5);
  });

  it("behind the trusted proxy counts per edge address, ignores forwarding chains and adds nothing else", async () => {
    const limiter = memoryLimiter();
    const limits = new VisitorLimits(limiter, "trusted");
    const bucket = { scope: "oauth-protocol", max: 120, window: 60 };
    await limits.byAddress(new Headers(forged), bucket);
    // The same key the route used before: scope and the edge's X-Real-IP.
    expect(limiter.calls).toEqual([
      ["oauth-protocol", "198.51.100.42", 120, 60],
    ]);
    await limits.byAddress(
      new Headers({ ...forged, "x-real-ip": "198.51.100.42, 203.0.113.1" }),
      bucket,
    );
    expect(limiter.calls[1]?.[1]).toBe("127.0.0.1");
    await limits.byTarget("owner@example.test", [bucket], bucket);
    await limits.byInstallation(bucket);
    expect(limiter.calls).toHaveLength(2);
    const trusted = emailLimits("trusted");
    for (let index = 0; index < 20; index += 1)
      expect((await trusted.send("owner@example.test")).status).toBe(200);
    const verified = await trusted.verify("owner@example.test");
    expect(verified.headers.get("set-cookie")).toBeNull();
    expect(trusted.limiter.calls).toEqual([]);
  });

  it("without the trusted proxy never lets a forwarding header choose a bucket", async () => {
    const limiter = memoryLimiter();
    await new VisitorLimits(limiter, "none").byAddress(new Headers(forged), {
      scope: "oauth-protocol",
      max: 1,
      window: 60,
    });
    expect(limiter.calls).toEqual([]);
  });

  it("C02 a flood of codes for one inbox does not stop another, whatever alias reaches it", async () => {
    const limits = emailLimits();
    for (let index = 0; index < 5; index += 1)
      expect((await limits.send("owner@example.test")).status).toBe(200);
    for (const alias of [
      " Owner@Example.TEST ",
      "owner+club@example.test",
      "OWNER+other@example.test",
    ]) {
      const refused = await limits.send(alias);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("cache-control")).toBe("no-store, private");
      expect(refused.headers.get("retry-after")).toBe("60");
      expect(await refused.json()).toEqual({
        code: "RATE_LIMITED",
        message:
          "Too many codes were requested for this email address. Wait a minute, then try again.",
      });
    }
    expect((await limits.send("member@example.test")).status).toBe(200);
    expect(limits.reached()).toBe(6);
    // Gmail ignores dots, and googlemail.com is the same mailbox.
    for (let index = 0; index < 5; index += 1)
      expect((await limits.send("m.e.m.b.e.r@gmail.com")).status).toBe(200);
    expect((await limits.send("memb.er+x@googlemail.com")).status).toBe(429);
    // Bucket names hold a keyed hash, never the address or its plain hash.
    const plain = createHash("sha256")
      .update("owner@example.test")
      .digest("hex");
    for (const [, identity] of limits.limiter.calls) {
      expect(identity).not.toContain("@");
      expect(identity).not.toBe(plain);
    }
  });

  it("C02 refuses every address with the same wording, and verification has its own allowance", async () => {
    const limits = emailLimits();
    const refusals = [];
    for (const email of ["member@example.test", "nobody@example.test"]) {
      for (let index = 0; index < 5; index += 1) await limits.send(email);
      refusals.push(await limits.send(email));
    }
    expect(refusals.map((response) => response.status)).toEqual([429, 429]);
    const [first, second] = await Promise.all(
      refusals.map((response) => response.json()),
    );
    expect(first).toEqual(second);
    for (let index = 0; index < 10; index += 1)
      expect((await limits.verify("member@example.test")).status).toBe(200);
    const guessed = await limits.verify("member@example.test");
    expect(guessed.status).toBe(429);
    expect((await guessed.json()).message).toBe(
      "Too many sign-in attempts for this email address. Wait a minute, then request a new code.",
    );
  });

  it("C02 an inbox gets at most ten codes an hour", async () => {
    const limits = emailLimits();
    const inbox = limits.codes.inbox("owner@example.test");
    limits.limiter.counts.set(`email-code-send-hour:${inbox}`, 10);
    const refused = await limits.send("owner+later@example.test");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("3600");
    expect((await refused.json()).message).toContain("Wait up to an hour");
    expect((await limits.send("member@example.test")).status).toBe(200);
  });

  it("C02 only a successful sign-in sets the known-device cookie", async () => {
    const limits = emailLimits();
    // A wrong guess must never mint a cookie: it would lift the shared caps
    // that bound guessing across accounts.
    for (const status of [400, 401, 403, 429, 500]) {
      limits.answerWith(status);
      const refused = await limits.verify("owner@example.test");
      expect(refused.status).toBe(status);
      expect(refused.headers.get("set-cookie")).toBeNull();
    }
    limits.answerWith(200);
    const signedIn = await limits.verify("owner@example.test");
    expect(signedIn.headers.get("set-cookie")).toMatch(
      /^rotapress_known_device=/,
    );
    // Sending a code never sets it either.
    const sent = await limits.send("owner@example.test");
    expect(sent.headers.get("set-cookie")).toBeNull();
  });

  it("C02 a full installation cap refuses before counting the target, and a known device still signs in", async () => {
    const limits = emailLimits();
    const signedIn = await limits.verify("owner@example.test");
    const setCookie = signedIn.headers.get("set-cookie")!;
    expect(setCookie).toMatch(
      /^rotapress_known_device=\d+\.[A-Za-z0-9_-]{43}; Path=\/api\/auth; Max-Age=15552000; HttpOnly; SameSite=Lax; Secure$/,
    );
    const cookie = setCookie.split(";")[0]!;
    const { installation } = emailCodeBuckets.send;
    limits.limiter.counts.set(
      `${installation.scope}:installation`,
      installation.max,
    );
    const calls = limits.limiter.calls.length;
    const busy = await limits.send("fresh@example.test");
    expect(busy.status).toBe(429);
    expect((await busy.json()).message).toBe(
      "Sign-in is busy right now. Wait a minute, then try again.",
    );
    expect(limits.limiter.calls).toHaveLength(calls);
    // The owner's usual browser skips only the shared cap, only for that inbox.
    expect((await limits.send("owner@example.test", cookie)).status).toBe(200);
    expect((await limits.send("fresh@example.test", cookie)).status).toBe(429);
    const [name, value] = cookie.split("=");
    const [issued, mac] = value!.split(".");
    const changed = mac!.endsWith("A") ? "B" : "A";
    const tampered = `${name}=${issued}.${mac!.slice(0, -1)}${changed}`;
    expect((await limits.send("owner@example.test", tampered)).status).toBe(
      429,
    );
    const expired = limits.codes
      .deviceCookie(
        limits.codes.inbox("owner@example.test"),
        Math.floor(Date.now() / 1000) - 181 * 24 * 60 * 60,
      )
      .split(";")[0]!;
    expect((await limits.send("owner@example.test", expired)).status).toBe(429);
  });

  it("normalizes only text addresses, and only for counting", () => {
    expect(baseMailbox("  Owner+Club@Example.Test")).toBe("owner@example.test");
    expect(baseMailbox("j.o.h.n+x@GoogleMail.com")).toBe("john@gmail.com");
    expect(baseMailbox("j.o.h.n@example.test")).toBe("j.o.h.n@example.test");
    expect(baseMailbox("+only@example.test")).toBe("+only@example.test");
    expect(baseMailbox(["owner@example.test"])).toBe("");
  });
});
