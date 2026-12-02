import { describe, expect, it, vi } from "vitest";
import {
  requireRecentActor,
  type TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import {
  browserWithoutVersions,
  sessionContextChanged,
} from "../../src/core/auth/request_address";
import {
  defaultRecentSignInHours,
  recentSignInHourChoices,
  recentSignInHours,
  sensitiveSessionWindowMs,
} from "../../src/core/auth/recent_authentication";

const chrome = (version: string, platform: string) =>
  `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`;
const windows = "Windows NT 10.0; Win64; x64";
const mac = "Macintosh; Intel Mac OS X 10_15_7";

describe("sensitive changes in an established session", () => {
  const actor: TrustedActor = {
    userId: "synthetic-owner",
    email: "owner@example.test",
    emailVerified: true,
    sessionId: "synthetic-session",
    authenticatedAt: new Date(),
    authMethod: "email-otp",
  };
  it("allows a working day, rejects changed context and does not trust invalid or future authentication times", () => {
    const now = Date.now();
    const time = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      for (const age of [
        0,
        16 * 60_000,
        8 * 3600_000,
        sensitiveSessionWindowMs,
      ])
        expect(() =>
          requireRecentActor({
            ...actor,
            authenticatedAt: new Date(now - age),
          }),
        ).not.toThrow();
      for (const authenticatedAt of [
        new Date(now - sensitiveSessionWindowMs - 1),
        new Date(now + 1),
        new Date(NaN),
      ])
        expect(() => requireRecentActor({ ...actor, authenticatedAt })).toThrow(
          expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }),
        );
      expect(() =>
        requireRecentActor({ ...actor, sessionContextChanged: true }),
      ).toThrow(expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }));
    } finally {
      time.mockRestore();
    }
  });
  it("enforces each window the owner can choose and keeps 12 hours as the default", () => {
    const now = Date.now();
    const time = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      expect(defaultRecentSignInHours).toBe(12);
      expect(sensitiveSessionWindowMs).toBe(12 * 3600_000);
      expect([...recentSignInHourChoices]).toEqual([12, 24, 168, 0]);
      for (const hours of [12, 24, 168] as const) {
        const limit = hours * 3600_000;
        const at = (age: number) => ({
          ...actor,
          recentSignInHours: hours,
          authenticatedAt: new Date(now - age),
        });
        expect(() => requireRecentActor(at(limit))).not.toThrow();
        expect(() => requireRecentActor(at(limit + 1))).toThrow(
          expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }),
        );
        // A changed browser still asks at once, whatever the window.
        expect(() =>
          requireRecentActor({ ...at(0), sessionContextChanged: true }),
        ).toThrow(expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }));
      }
      // Never: an old sign-in may make sensitive changes, but a different
      // browser and an invalid or future sign-in time are still refused.
      const never = { ...actor, recentSignInHours: 0 as const };
      expect(() =>
        requireRecentActor({
          ...never,
          authenticatedAt: new Date(now - 30 * 24 * 3600_000),
        }),
      ).not.toThrow();
      for (const changed of [
        { ...never, sessionContextChanged: true },
        { ...never, authenticatedAt: new Date(now + 1) },
        { ...never, authenticatedAt: new Date(NaN) },
      ])
        expect(() => requireRecentActor(changed)).toThrow(
          expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }),
        );
      // An actor built without a stored choice uses the default, never longer.
      expect(() =>
        requireRecentActor({
          ...actor,
          authenticatedAt: new Date(now - 12 * 3600_000 - 1),
        }),
      ).toThrow(expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }));
      // Nothing outside the choices can become Never or a longer window.
      for (const value of [
        1,
        2,
        169,
        720,
        -1,
        Number.POSITIVE_INFINITY,
        "0",
        "168",
        null,
        undefined,
      ])
        expect(recentSignInHours(value)).toBe(12);
    } finally {
      time.mockRestore();
    }
  });
  it("names the configured window in plain words", () => {
    const old = new Date(Date.now() - 8 * 24 * 3600_000);
    for (const [hours, words] of [
      [12, "for another 12 hours."],
      [24, "for another day."],
      [168, "for another week."],
    ] as const)
      expect(() =>
        requireRecentActor({
          ...actor,
          authenticatedAt: old,
          recentSignInHours: hours,
        }),
      ).toThrow(
        expect.objectContaining({ message: expect.stringContaining(words) }),
      );
  });
  it("treats a browser or system update as the same browser, but not a different browser or device", () => {
    const signedIn = chrome("130.0.6723.59", windows);
    const changed = (userAgent: string) =>
      sessionContextChanged(
        { userAgent: signedIn },
        new Headers({ "user-agent": userAgent }),
        "none",
      );
    expect(changed(chrome("131.0.6778.86", windows))).toBe(false);
    expect(changed(chrome("131.0.0.0", "Windows NT 11.0; Win64; x64"))).toBe(
      false,
    );
    expect(changed(chrome("131.0.0.0", mac))).toBe(true);
    expect(
      changed(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
      ),
    ).toBe(true);
    expect(changed(`${chrome("131.0.0.0", windows)} Edg/131.0.2903.70`)).toBe(
      true,
    );
    expect(
      changed(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(true);
    const safari = (version: string, os: string) =>
      `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
    expect(browserWithoutVersions(safari("17.5", "17_5"))).toBe(
      browserWithoutVersions(safari("18.1", "18_1")),
    );
    expect(browserWithoutVersions(safari("18.1", "18_1"))).not.toBe(
      browserWithoutVersions(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      ),
    );
    // Only version numbers are ignored; any other change still counts.
    expect(changed("curl/8.4.0")).toBe(true);
    expect(
      sessionContextChanged(
        { userAgent: "Synthetic client" },
        new Headers({ "user-agent": "Synthetic Client" }),
        "none",
      ),
    ).toBe(true);
  });
  it("uses only the configured proxy address and the original browser snapshot", () => {
    const session = {
      ipAddress: "198.51.100.10",
      userAgent: "Synthetic browser",
    };
    const headers = new Headers({
      "x-real-ip": session.ipAddress,
      "user-agent": session.userAgent,
    });
    expect(sessionContextChanged(session, headers, "trusted")).toBe(false);
    headers.set("x-forwarded-for", "203.0.113.1");
    expect(sessionContextChanged(session, headers, "trusted")).toBe(false);
    headers.set("x-real-ip", "198.51.100.11");
    expect(sessionContextChanged(session, headers, "trusted")).toBe(true);
    expect(sessionContextChanged(session, headers, "none")).toBe(false);
    headers.delete("x-real-ip");
    expect(sessionContextChanged(session, headers, "trusted")).toBe(true);
    headers.set("user-agent", "Different browser");
    expect(sessionContextChanged(session, headers, "none")).toBe(true);
    // A browser update behind the trusted proxy: same browser, address still checked.
    const proxied = {
      ipAddress: "198.51.100.10",
      userAgent: chrome("130.0.0.0", windows),
    };
    const updated = new Headers({
      "x-real-ip": "198.51.100.10",
      "user-agent": chrome("131.0.0.0", windows),
    });
    expect(sessionContextChanged(proxied, updated, "trusted")).toBe(false);
    updated.set("x-real-ip", "198.51.100.12");
    expect(sessionContextChanged(proxied, updated, "trusted")).toBe(true);
    expect(sessionContextChanged(proxied, updated, "none")).toBe(false);
    headers.delete("user-agent");
    expect(sessionContextChanged(session, headers, "none")).toBe(true);
    expect(sessionContextChanged({}, headers, "trusted")).toBe(false);
    expect(
      sessionContextChanged(
        { ipAddress: "2001:db8:0:0:0:0:0:1" },
        new Headers({ "x-real-ip": "2001:db8::1" }),
        "trusted",
      ),
    ).toBe(false);
  });
});
