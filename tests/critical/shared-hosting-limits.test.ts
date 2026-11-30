import { createHash, randomBytes } from "node:crypto";
import { eq, like } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { upsert, type Database } from "@engine";
import { rateLimit, verification } from "@schema/auth";
import {
  clubTables,
  openTestDatabases,
  truncateCascade,
  type TestDatabases,
} from "../support/database";

/*
 * Shared hosting runs with ROTAPRESS_PROXY=none (as this test configuration does):
 * every request reaches Better Auth from one address. These checks use real
 * Better Auth storage, the real routes and the application limiter.
 */

const delivery = vi.hoisted(() => ({ codes: new Map<string, string>() }));
vi.mock("@/composition/email", async (original) => ({
  ...(await original<typeof import("../../src/composition/email")>()),
  mailer: {
    async sendVerificationCode(email: string, code: string) {
      delivery.codes.set(email, code);
    },
  },
}));
vi.mock("@/core/config", async () => {
  const { runtimeConfiguration } =
    await import("../../src/core/runtime_configuration");
  const { testRuntimeEnvironment } = await import("../support/database");
  const env = await testRuntimeEnvironment();
  return {
    config: runtimeConfiguration({
      ...env,
      ROTAPRESS_PROXY: "none",
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    }),
    serverEmail: {
      remoteEnabled: false,
      localEnabled: false,
      connection: null,
    },
  };
});
// Fixture: the MCP transport is switched on. Every other step is real.
vi.mock("@/composition/automation", async (original) => ({
  ...(await original<typeof import("../../src/composition/automation")>()),
  automationAvailability: { requireEnabled: async () => undefined },
}));

let databases: TestDatabases;
let migrator: Database;
let origin: string;
let resource: string;
let closeRuntimeDatabase: (() => Promise<void>) | undefined;
let POST: typeof import("../../src/app/api/auth/[...all]/route").POST;
let protocol: typeof import("../../src/integrations/automation/oauth/http").oauthProtocolRequest;
let automation: typeof import("../../src/composition/automation").automationAccess;

const unique = () => randomBytes(6).toString("hex");
const appKey = (scope: string, identity: string) =>
  `app:${scope}:${createHash("sha256").update(identity).digest("hex")}`;
/** Better Auth's bucket for a path when every visitor has the same address. */
const libraryKey = (path: string) => `127.0.0.1|${path}`;

async function bucket(key: string) {
  const [row] = await migrator
    .select({ count: rateLimit.count })
    .from(rateLimit)
    .where(eq(rateLimit.key, key));
  return row?.count ?? 0;
}

async function fill(key: string, count: number) {
  const lastRequest = Date.now();
  await upsert(
    migrator,
    rateLimit,
    { id: key, key, count, lastRequest },
    { target: rateLimit.key, set: { count, lastRequest } },
  );
}

function auth(path: string, body: Record<string, string>) {
  return POST(
    new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        // Browser-supplied forwarding headers never choose a bucket.
        "x-real-ip": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
        "x-forwarded-for": "203.0.113.9",
        "cf-connecting-ip": "192.0.2.9",
      },
      body: JSON.stringify(body),
    }),
  );
}

const sendCode = (email: string) =>
  auth("/email-otp/send-verification-otp", { email, type: "sign-in" });

function token(clientId: string) {
  return protocol(
    new Request(`${origin}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code: randomBytes(16).toString("hex"),
        code_verifier: randomBytes(32).toString("base64url"),
        redirect_uri: `${origin}/synthetic-oauth-callback`,
        resource,
      }).toString(),
    }),
  );
}

function credential() {
  return `Bearer rp_${randomBytes(24).toString("base64url")}`;
}

function authenticate(authorization: string) {
  return automation.authenticate(
    new Request(`${origin}/api/v1/pages`, { headers: { authorization } }),
    { transport: "rest" },
  );
}

beforeAll(async () => {
  databases = await openTestDatabases();
  migrator = databases.migrator;
  origin = (await import("../../src/core/config")).config.APP_URL;
  resource = (await import("../../src/core/auth/automation_oauth"))
    .automationResource;
  ({ POST } = await import("../../src/app/api/auth/[...all]/route"));
  ({ oauthProtocolRequest: protocol } =
    await import("../../src/integrations/automation/oauth/http"));
  ({ automationAccess: automation } =
    await import("../../src/composition/automation"));
  ({ closeDatabase: closeRuntimeDatabase } =
    await import("../../src/infrastructure/database/client"));
});

beforeEach(async () => {
  await truncateCascade(migrator, [...clubTables, rateLimit, verification]);
  delivery.codes.clear();
});

afterAll(async () => {
  await truncateCascade(migrator, [...clubTables, rateLimit, verification]);
  await closeRuntimeDatabase?.();
  await databases?.close();
});

describe("C02 email codes on shared hosting", () => {
  it("a flood of codes for one address does not stop another address, and refused requests never reach the shared cap", async () => {
    const victim = `owner-${unique()}@example.test`;
    for (let index = 0; index < 5; index += 1)
      expect((await sendCode(victim)).status).toBe(200);
    for (const variant of [victim, victim.toUpperCase(), ` ${victim} `]) {
      const refused = await sendCode(variant);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("cache-control")).toBe("no-store, private");
      expect(await refused.json()).toMatchObject({ code: "RATE_LIMITED" });
    }
    const other = `member-${unique()}@example.test`;
    expect((await sendCode(other)).status).toBe(200);
    expect(delivery.codes.has(other)).toBe(true);
    // Five accepted codes for the victim and one for the other address.
    expect(await bucket(libraryKey("/email-otp/send-verification-otp"))).toBe(
      6,
    );
  });

  it("refuses an address with an account exactly like an address without one", async () => {
    const member = `member-${unique()}@example.test`;
    expect((await sendCode(member)).status).toBe(200);
    const signedIn = await auth("/sign-in/email-otp", {
      email: member,
      otp: delivery.codes.get(member)!,
    });
    expect(signedIn.status).toBe(200);
    const nobody = `nobody-${unique()}@example.test`;
    const accepted = [await sendCode(member), await sendCode(nobody)];
    expect(accepted.map((response) => response.status)).toEqual([200, 200]);
    expect(await accepted[0]!.json()).toEqual(await accepted[1]!.json());
    // Bring both addresses to the five-code allowance (member has two, nobody one).
    for (let index = 0; index < 3; index += 1)
      expect((await sendCode(member)).status).toBe(200);
    for (let index = 0; index < 4; index += 1)
      expect((await sendCode(nobody)).status).toBe(200);
    const refused = [await sendCode(member), await sendCode(nobody)];
    expect(refused.map((response) => response.status)).toEqual([429, 429]);
    const [first, second] = await Promise.all(
      refused.map((response) => response.json()),
    );
    expect(first).toEqual(second);
    expect(refused[0]!.headers.get("retry-after")).toBe(
      refused[1]!.headers.get("retry-after"),
    );
  });

  it("bounds guesses per address and keeps the installation-wide cap", async () => {
    const victim = `owner-${unique()}@example.test`;
    expect((await sendCode(victim)).status).toBe(200);
    for (let index = 0; index < 10; index += 1)
      expect(
        (await auth("/sign-in/email-otp", { email: victim, otp: "000000" }))
          .status,
      ).not.toBe(429);
    const guessed = await auth("/sign-in/email-otp", {
      email: victim,
      otp: "000000",
    });
    expect(guessed.status).toBe(429);
    expect(await guessed.json()).toMatchObject({ code: "RATE_LIMITED" });
    const member = `member-${unique()}@example.test`;
    expect((await sendCode(member)).status).toBe(200);
    expect(
      (
        await auth("/sign-in/email-otp", {
          email: member,
          otp: delivery.codes.get(member)!,
        })
      ).status,
    ).toBe(200);
    // The library's bucket is the installation-wide cap: once it is full, a
    // fresh address is refused by Better Auth itself.
    await fill(libraryKey("/email-otp/send-verification-otp"), 30);
    const capped = await sendCode(`fresh-${unique()}@example.test`);
    expect(capped.status).toBe(429);
    expect(Number(capped.headers.get("x-retry-after"))).toBeGreaterThan(0);
    expect(
      await migrator
        .select({ id: verification.id })
        .from(verification)
        .where(like(verification.identifier, "%fresh-%")),
    ).toEqual([]);
  });
});

describe("C14 OAuth clients and automation credentials on shared hosting", () => {
  it("a token flood for one client does not stop another client, and the installation-wide cap holds", async () => {
    const flooded = `synthetic-${unique()}`;
    for (let index = 0; index < 20; index += 1)
      expect((await token(flooded)).status).not.toBe(429);
    const refused = await token(flooded);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({
      error: "temporarily_unavailable",
    });
    expect((await token(`synthetic-${unique()}`)).status).not.toBe(429);
    expect(await bucket(libraryKey("/oauth2/token"))).toBe(21);
    await fill(libraryKey("/oauth2/token"), 200);
    expect((await token(`synthetic-${unique()}`)).status).toBe(429);
  });

  it("an automation credential flood does not stop another credential, and the installation-wide cap holds", async () => {
    const flooded = credential();
    await fill(appKey("automation-auth-credential", flooded), 240);
    await expect(authenticate(flooded)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
    });
    await expect(authenticate(credential())).rejects.toMatchObject({
      code: "AUTOMATION_AUTH_REQUIRED",
      status: 401,
    });
    await fill(appKey("automation-auth-credential-all", "installation"), 2400);
    await expect(authenticate(credential())).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
    });
  });
});

describe("C15 behind the trusted proxy", () => {
  it("keeps one application bucket per edge address under the same keys as before", async () => {
    const { RequestLimiter } = await import("../../src/core/RequestLimiter");
    const { VisitorLimits } =
      await import("../../src/core/auth/visitor_limits");
    const limits = new VisitorLimits(
      new RequestLimiter(databases.db),
      "trusted",
    );
    const scope = `trusted-check-${unique()}`;
    const quota = { max: 1, window: 60 };
    const first = new Headers({
      "x-real-ip": "198.51.100.42",
      "x-forwarded-for": "203.0.113.1",
    });
    await limits.byAddress(first, scope, quota);
    // A forged forwarding chain does not open a new bucket for the same edge address.
    first.set("x-forwarded-for", "203.0.113.2");
    await expect(limits.byAddress(first, scope, quota)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
    await limits.byAddress(
      new Headers({ "x-real-ip": "198.51.100.43" }),
      scope,
      quota,
    );
    expect(await bucket(appKey(scope, "198.51.100.42"))).toBe(2);
    expect(await bucket(appKey(scope, "198.51.100.43"))).toBe(1);
    await limits.byTarget(scope, "owner@example.test", quota, quota);
    await limits.byTarget(scope, "owner@example.test", quota, quota);
    expect(await bucket(appKey(scope, "owner@example.test"))).toBe(0);
  });
});
