import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "../../src/proxy";

const club = "https://club.example.test";
const navigation = {
  "sec-fetch-site": "cross-site",
  "sec-fetch-mode": "navigate",
  "sec-fetch-dest": "document",
};

describe("C14 OAuth browser navigation boundary", () => {
  it("passes external OAuth navigation and its signed sign-in handoff to route validation", () => {
    for (const path of [
      "/api/auth/oauth2/authorize",
      "/api/automation/oauth/sign-in",
    ]) {
      const response = proxy(
        new NextRequest(`${club}${path}`, { headers: navigation }),
      );
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("keeps cross-site fetches, frames, preflight, mutations and other API routes blocked", () => {
    for (const [path, method, mode, destination] of [
      ["/api/auth/oauth2/authorize", "GET", "cors", "empty"],
      ["/api/auth/oauth2/authorize", "GET", "navigate", "iframe"],
      ["/api/auth/oauth2/authorize", "GET", "", ""],
      ["/api/auth/oauth2/authorize", "POST", "navigate", "document"],
      ["/api/auth/oauth2/authorize", "OPTIONS", "cors", "empty"],
      ["/api/automation/oauth/sign-in", "GET", "cors", "empty"],
      ["/api/auth/get-session", "GET", "navigate", "document"],
      [
        "/api/admin/integrations/automation/oauth",
        "POST",
        "navigate",
        "document",
      ],
      ["/api/v1/pages", "GET", "cors", "empty"],
      ["/api/v1/pages", "OPTIONS", "cors", "empty"],
      ["/api/auth/oauth2/consent", "POST", "cors", "empty"],
      ["/api/mcp/other", "POST", "cors", "empty"],
    ]) {
      const response = proxy(
        new NextRequest(`${club}${path}`, {
          method,
          headers: {
            ...navigation,
            "sec-fetch-mode": mode,
            "sec-fetch-dest": destination,
          },
        }),
      );
      expect(response.status, `${method} ${path} ${mode}/${destination}`).toBe(
        403,
      );
    }
  });

  it("lets AI apps call the MCP, token, revocation and registration endpoints from their own origin", () => {
    for (const path of [
      "/api/mcp",
      "/api/auth/oauth2/token",
      "/api/auth/oauth2/revoke",
      "/api/auth/oauth2/register",
    ]) {
      const headers = {
        origin: "https://app.example.test",
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "cors",
        "sec-fetch-dest": "empty",
      };
      const call = proxy(
        new NextRequest(`${club}${path}`, { method: "POST", headers }),
      );
      expect(call.headers.get("x-middleware-next"), path).toBe("1");
      const preflight = proxy(
        new NextRequest(`${club}${path}`, { method: "OPTIONS", headers }),
      );
      expect(preflight.status, path).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
      expect(preflight.headers.get("access-control-allow-headers")).toContain(
        "authorization",
      );
      // Open to any origin means no cookies: the browser will not send them.
      expect(preflight.headers.has("access-control-allow-credentials")).toBe(
        false,
      );
    }
  });
});
