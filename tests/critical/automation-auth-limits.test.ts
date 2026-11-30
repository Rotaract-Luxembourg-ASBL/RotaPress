import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "../../src/core/DomainError";

/*
 * Credential checks for REST and MCP automation. Behind the trusted proxy each
 * client address is counted before verification, as before. Without it, only
 * refused credentials share one bucket, so invented keys cannot crowd out a
 * valid connection. The library and session lookups are stand-ins here; the
 * database case is in shared-hosting-limits.test.ts.
 */

const state = vi.hoisted(() => ({ proxy: "none" as "none" | "trusted" }));
vi.mock("@/core/config", () => ({
  config: {
    get ROTAPRESS_PROXY() {
      return state.proxy;
    },
    APP_URL: "http://127.0.0.1:3000",
  },
}));
const organizationId = "5b0f3a5e-8f3b-4d39-9a3e-2d3f7b1c9a01";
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
  new Request("http://127.0.0.1:3000/api/v1/pages", {
    headers: {
      authorization: `Bearer ${key}`,
      "x-real-ip": "198.51.100.42",
      "x-forwarded-for": "203.0.113.1",
    },
  });
const authenticate = (key: string) =>
  access.authenticate(request(key), { transport: "rest" });

beforeEach(() => {
  limiter = memoryLimiter();
  access = new AutomationAccess(
    {} as never,
    { require: async () => ({ organizationId }) } as never,
    limiter as never,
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
            permissions: { automation: ["website:read"] },
          },
        }
      : { valid: false, error: { code: "KEY_NOT_FOUND" }, key: null },
  );
});

describe("C14 automation credentials without a trustworthy client address", () => {
  it("invented credentials share one bucket and never block a valid connection", async () => {
    state.proxy = "none";
    for (let index = 0; index < 240; index += 1)
      await expect(
        authenticate(`rp_${String(index).padStart(30, "x")}`),
      ).rejects.toMatchObject({
        code: "AUTOMATION_AUTH_REQUIRED",
        status: 401,
      });
    await expect(authenticate(`rp_${"y".repeat(30)}`)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
    });
    const principal = await authenticate(validKey);
    expect(principal.keyId).toBe("key-1");
    // The valid credential counted only against its own allowance.
    expect(limiter.calls.at(-1)).toEqual(["automation-request", "key-1"]);
    expect(
      limiter.calls.filter(([scope]) => scope === "automation-auth-invalid"),
    ).toHaveLength(241);
    expect(
      limiter.calls.some(([, identity]) => identity.includes("198.51.100")),
    ).toBe(false);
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
