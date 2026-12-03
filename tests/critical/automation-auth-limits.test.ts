import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "../../src/core/DomainError";

/*
 * Credential checks for REST and MCP automation. Behind the trusted proxy each
 * client address is counted before verification, as before. Without it nothing
 * is counted before verification: a refused or expired credential always keeps
 * its 401 and OAuth challenge, so clients refresh, and a valid connection keeps
 * its own limits. The library and session lookups are stand-ins here; the
 * database case is in shared-hosting-limits.test.ts.
 */

const state = vi.hoisted(() => ({ proxy: "none" as "none" | "trusted" }));
vi.mock("@/core/config", async () => {
  const { boundaryConfig } = await import("../support/config");
  const base = boundaryConfig().config;
  return {
    config: {
      ...base,
      get ROTAPRESS_PROXY() {
        return state.proxy;
      },
    },
  };
});
const organizationId = "5b0f3a5e-8f3b-4d39-9a3e-2d3f7b1c9a01";
/** What the key's holder may do now; a test changes it to demote them. */
const holder = vi.hoisted(() => ({
  capabilities: ["admin.access", "integrations.manage", "cms.edit"],
}));
const validKey = `rp_${"v".repeat(30)}`;
const verifyApiKey = vi.hoisted(() =>
  vi.fn<(input: { body: { key: string } }) => Promise<unknown>>(),
);
vi.mock("@/core/auth/server", () => ({ auth: { api: { verifyApiKey } } }));
vi.mock("@/core/auth/scheduled_actor", () => ({
  scheduledActor: async () => ({
    actor: { userId: "user-1", email: "owner@example.test" },
  }),
}));
import { AutomationAccess } from "../../src/integrations/automation/AutomationAccess";
import { withOAuthChallenge } from "../../src/integrations/automation/oauth/challenge";
import { handle, json } from "../../src/core/http";

function memoryLimiter() {
  const counts = new Map<string, number>();
  const calls: [string, string][] = [];
  return {
    counts,
    calls,
    async consume(scope: string, identity: string, max: number) {
      calls.push([scope, identity]);
      const key = `${scope}:${identity}`;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (count > max)
        throw new DomainError("RATE_LIMITED", "Too many requests.", 429);
    },
    async full() {
      return false;
    },
  };
}

let limiter: ReturnType<typeof memoryLimiter>;
let access: AutomationAccess;

const request = (key: string) =>
  new Request("http://127.0.0.1:3000/api/mcp", {
    headers: {
      authorization: `Bearer ${key}`,
      "x-real-ip": "198.51.100.42",
      "x-forwarded-for": "203.0.113.1",
    },
  });
const authenticate = (key: string, transport: "rest" | "mcp" = "rest") =>
  access.authenticate(request(key), { transport });

beforeEach(() => {
  holder.capabilities = ["admin.access", "integrations.manage", "cms.edit"];
  limiter = memoryLimiter();
  access = new AutomationAccess(
    {} as never,
    {
      require: async (_actor: unknown, capability: string) => {
        if (!holder.capabilities.includes(capability))
          throw new DomainError("ACCESS_DENIED", "Not permitted.");
        return { organizationId, capabilities: holder.capabilities };
      },
    } as never,
    limiter as never,
    {
      // An MCP OAuth access token that has expired (they last 300 seconds).
      authenticate: async () => {
        throw new DomainError(
          "OAUTH_TOKEN_EXPIRED",
          "Reconnect your AI client.",
          401,
        );
      },
    } as never,
  );
  verifyApiKey.mockReset().mockImplementation(async ({ body }) =>
    body.key === validKey
      ? {
          valid: true,
          error: null,
          key: {
            id: "key-1",
            referenceId: "user-1",
            metadata: {
              purpose: "rotapress-automation-v1",
              transport: "rest",
              sessionId: "session-1",
              organizationId,
              sourceOrigins: [],
            },
            permissions: { automation: ["website:read", "members:read"] },
          },
        }
      : { valid: false, error: { code: "KEY_NOT_FOUND" }, key: null },
  );
});

describe("C14 automation credentials without a trustworthy client address", () => {
  it("a flood of invented credentials never turns a refused or expired one into 429", async () => {
    state.proxy = "none";
    for (let index = 0; index < 500; index += 1)
      await expect(
        authenticate(`rp_${String(index).padStart(30, "x")}`),
      ).rejects.toMatchObject({
        code: "AUTOMATION_AUTH_REQUIRED",
        status: 401,
      });
    // An expired MCP token still gets 401 with the challenge that starts a refresh.
    const expired = withOAuthChallenge(
      await handle(async () => {
        await authenticate(`rpo_${"e".repeat(30)}`, "mcp");
        return json({});
      }),
    );
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toContain(
      'Bearer resource_metadata="http://127.0.0.1:3000/.well-known/oauth-protected-resource/api/mcp"',
    );
    const principal = await authenticate(validKey);
    expect(principal.keyId).toBe("key-1");
    // Nothing is counted before verification; the valid key has its own allowance.
    expect(limiter.calls).toEqual([["automation-request", "key-1"]]);
  });

  it("a key follows its holder's current role on every use", async () => {
    state.proxy = "none";
    // The key was granted two actions; the holder's role backs only one now.
    expect((await authenticate(validKey)).scopes).toEqual(["website:read"]);
    // An administrator made editor keeps the dashboard but may no longer hold
    // keys: the key stops at once instead of working until it expires.
    holder.capabilities = ["admin.access", "cms.edit"];
    await expect(authenticate(validKey)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    // Nothing was counted for the refused use.
    expect(limiter.calls).toEqual([["automation-request", "key-1"]]);
    holder.capabilities = [
      "admin.access",
      "integrations.manage",
      "cms.edit",
      "members.review",
    ];
    expect((await authenticate(validKey)).scopes).toEqual([
      "website:read",
      "members:read",
    ]);
  });

  it("behind the trusted proxy keeps one bucket per client address, checked before verification", async () => {
    state.proxy = "trusted";
    await expect(authenticate(`rp_${"z".repeat(30)}`)).rejects.toMatchObject({
      status: 401,
    });
    await authenticate(validKey);
    expect(limiter.calls).toEqual([
      ["automation-auth", "198.51.100.42"],
      ["automation-auth", "198.51.100.42"],
      ["automation-request", "key-1"],
    ]);
  });
});
