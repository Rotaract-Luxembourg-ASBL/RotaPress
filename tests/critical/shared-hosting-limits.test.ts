import { createHash, randomBytes, randomUUID } from "node:crypto";
import { count, eq, like, or } from "drizzle-orm";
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
import { oauthClient } from "@schema/oauth";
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

const secret = "synthetic-shared-hosting-limits-secret-000000000000";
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
      // The same synthetic value as `secret` (mock factories are hoisted).
      BETTER_AUTH_SECRET: "synthetic-shared-hosting-limits-secret-000000000000",
      INTEGRATION_ENCRYPTION_KEY: "1".repeat(64),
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
let routes: typeof import("../../src/app/api/auth/[...all]/route");
let protocol: typeof import("../../src/integrations/automation/oauth/http").oauthProtocolRequest;
let automation: typeof import("../../src/composition/automation").automationAccess;
let inbox: (email: string) => string;

const unique = () => randomBytes(6).toString("hex");
const appKey = (scope: string, identity: string) =>
  `app:${scope}:${createHash("sha256").update(identity).digest("hex")}`;
/** Better Auth's bucket for a path when every visitor has the same address. */
const libraryKey = (path: string) => `127.0.0.1|${path}`;
const sendBucket = libraryKey("/email-otp/send-verification-otp");

async function bucket(key: string) {
  const [row] = await migrator
    .select({ count: rateLimit.count })
    .from(rateLimit)
    .where(eq(rateLimit.key, key));
  return row?.count ?? 0;
}

async function fill(key: string, count: number, lastRequest = Date.now()) {
  await upsert(
    migrator,
    rateLimit,
    { id: key, key, count, lastRequest },
    { target: rateLimit.key, set: { count, lastRequest } },
  );
}

function auth(path: string, body: Record<string, string>, cookie?: string) {
  return routes.POST(
    new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        // Browser-supplied forwarding headers never choose a bucket.
        "x-real-ip": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
        "x-forwarded-for": "203.0.113.9",
        "cf-connecting-ip": "192.0.2.9",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

const sendCode = (email: string, cookie?: string) =>
  auth("/email-otp/send-verification-otp", { email, type: "sign-in" }, cookie);

/** Signs in with a real emailed code; returns the known-device cookie. */
async function signIn(email: string) {
  expect((await sendCode(email)).status).toBe(200);
  const signedIn = await auth("/sign-in/email-otp", {
    email,
    otp: delivery.codes.get(email)!,
  });
  expect(signedIn.status).toBe(200);
  const device = signedIn.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("rotapress_known_device="));
  expect(device).toContain("HttpOnly");
  return device!.split(";")[0]!;
}

function oauth(path: string, clientId: string) {
  const callback = `${origin}/synthetic-oauth-callback`;
  if (path === "/oauth2/authorize")
    return protocol(
      new Request(
        `${origin}/api/auth/oauth2/authorize?${new URLSearchParams({
          client_id: clientId,
          redirect_uri: callback,
          resource,
          response_type: "code",
          state: unique(),
          code_challenge_method: "S256",
          code_challenge: randomBytes(32).toString("base64url"),
        })}`,
      ),
    );
  const body: Record<string, string> =
    path === "/oauth2/token"
      ? {
          grant_type: "authorization_code",
          client_id: clientId,
          code: unique(),
          code_verifier: randomBytes(32).toString("base64url"),
          redirect_uri: callback,
          resource,
        }
      : { token: unique(), client_id: clientId };
  return protocol(
    new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    }),
  );
}

async function registeredClient() {
  const clientId = `registered-${unique()}`;
  await migrator.insert(oauthClient).values({
    id: randomUUID(),
    clientId,
    disabled: false,
    redirectUris: [`${origin}/synthetic-oauth-callback`],
  });
  return clientId;
}

const authenticate = (authorization: string) =>
  automation.authenticate(
    new Request(`${origin}/api/v1/pages`, { headers: { authorization } }),
    { transport: "rest" },
  );

beforeAll(async () => {
  databases = await openTestDatabases();
  migrator = databases.migrator;
  origin = (await import("../../src/core/config")).config.APP_URL;
  resource = (await import("../../src/core/auth/automation_oauth"))
    .automationResource;
  routes = await import("../../src/app/api/auth/[...all]/route");
  ({ oauthProtocolRequest: protocol } =
    await import("../../src/integrations/automation/oauth/http"));
  ({ automationAccess: automation } =
    await import("../../src/composition/automation"));
  ({ closeDatabase: closeRuntimeDatabase } =
    await import("../../src/infrastructure/database/client"));
  const { EmailCodeLimits } =
    await import("../../src/core/auth/email_code_limits");
  const codes = new EmailCodeLimits({} as never, secret, false);
  inbox = (email) => codes.inbox(email);
});

const tables = () => [...clubTables, rateLimit, verification, oauthClient];
beforeEach(async () => {
  await truncateCascade(migrator, tables());
  delivery.codes.clear();
});

afterAll(async () => {
  if (migrator) await truncateCascade(migrator, tables());
  await closeRuntimeDatabase?.();
  await databases?.close();
});

describe("C02 email codes on shared hosting", () => {
  it("a flood for one inbox does not stop another, whatever alias reaches it, and refusals never reach the library", async () => {
    const victim = `owner-${unique()}@example.test`;
    for (let index = 0; index < 5; index += 1)
      expect((await sendCode(victim)).status).toBe(200);
    expect(delivery.codes.get(victim)).toMatch(/^\d{8}$/);
    const [name, domain] = victim.split("@");
    for (const alias of [
      victim.toUpperCase(),
      ` ${victim} `,
      `${name}+club@${domain}`,
    ]) {
      const refused = await sendCode(alias);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("cache-control")).toBe("no-store, private");
      expect(await refused.json()).toMatchObject({ code: "RATE_LIMITED" });
    }
    const other = `member-${unique()}@example.test`;
    expect((await sendCode(other)).status).toBe(200);
    expect(delivery.codes.has(other)).toBe(true);
    // Five accepted codes for the victim and one for the other address.
    expect(await bucket(sendBucket)).toBe(6);
    // Stored bucket names use a keyed hash of the inbox, not the address.
    expect(await bucket(appKey("email-code-send", inbox(victim)))).toBe(8);
    expect(await bucket(appKey("email-code-send", victim))).toBe(0);
  });

  it("refuses an address with an account exactly like an address without one", async () => {
    const member = `member-${unique()}@example.test`;
    await signIn(member);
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

  it("bounds guesses and codes per inbox, keeps the installation cap, and lets a known device through", async () => {
    const member = `member-${unique()}@example.test`;
    const device = await signIn(member);
    const victim = `owner-${unique()}@example.test`;
    expect((await sendCode(victim)).status).toBe(200);
    for (let index = 0; index < 10; index += 1) {
      const wrong = await auth("/sign-in/email-otp", {
        email: victim,
        otp: "00000000",
      });
      expect(wrong.ok).toBe(false);
      expect(wrong.status).not.toBe(429);
      // A wrong code never mints a known-device cookie for the inbox.
      expect(
        wrong.headers
          .getSetCookie()
          .some((cookie) => cookie.startsWith("rotapress_known_device=")),
      ).toBe(false);
    }
    const guessed = await auth("/sign-in/email-otp", {
      email: victim,
      otp: "00000000",
    });
    expect(guessed.status).toBe(429);
    // At most ten codes an hour reach one inbox.
    await fill(appKey("email-code-send-hour", inbox(victim)), 10);
    const hourly = await sendCode(`${victim.split("@")[0]}+x@example.test`);
    expect(hourly.status).toBe(429);
    expect(hourly.headers.get("retry-after")).toBe("3600");
    // A full installation cap refuses a fresh address before writing its row.
    await fill(appKey("email-code-send-all", "installation"), 30);
    const library = await bucket(sendBucket);
    const fresh = `fresh-${unique()}@example.test`;
    const busy = await sendCode(fresh);
    expect(busy.status).toBe(429);
    expect((await busy.json()).message).toContain("Sign-in is busy");
    expect(await bucket(appKey("email-code-send", inbox(fresh)))).toBe(0);
    expect(await bucket(sendBucket)).toBe(library);
    expect(
      await migrator
        .select({ id: verification.id })
        .from(verification)
        .where(like(verification.identifier, "%fresh-%")),
    ).toEqual([]);
    // The member's usual browser still gets a code, for that member only.
    expect((await sendCode(member, device)).status).toBe(200);
    expect((await sendCode(fresh, device)).status).toBe(429);
  });
});

describe("C14 OAuth clients and automation credentials on shared hosting", () => {
  it("naming a registered client counts nothing against it and never waits for its lock", async () => {
    const { withOAuthGrantLock } =
      await import("../../src/integrations/automation/oauth/grant_lock");
    const { db } = await import("../../src/infrastructure/database/client");
    for (const path of [
      "/oauth2/authorize",
      "/oauth2/token",
      "/oauth2/revoke",
    ] as const) {
      const named = await registeredClient();
      // Well past what the client itself may send in a minute.
      for (let index = 0; index < 45; index += 1)
        expect([409, 429]).not.toContain((await oauth(path, named)).status);
      // The same while the client's grants are being changed.
      await withOAuthGrantLock(db, named, async () => {
        expect([409, 429]).not.toContain((await oauth(path, named)).status);
      });
    }
    // Neither the client's allowance nor a bucket every AI app shares was used.
    const [{ rows } = { rows: 0 }] = await migrator
      .select({ rows: count() })
      .from(rateLimit)
      .where(
        or(
          like(rateLimit.key, "app:oauth-%"),
          like(rateLimit.key, "%/oauth2/%"),
        ),
      );
    expect(rows).toBe(0);
  });

  it("invented client ids share one small bucket that registered clients never use", async () => {
    for (let index = 0; index < 30; index += 1) {
      const response = await oauth("/oauth2/token", `random-${unique()}`);
      expect(response.status).not.toBe(429);
    }
    const invented = await oauth("/oauth2/token", `random-${unique()}`);
    expect(invented.status).toBe(429);
    expect(
      await bucket(appKey("oauth-unknown-client", "installation")),
    ).toBeGreaterThanOrEqual(30);
    const client = await registeredClient();
    expect((await oauth("/oauth2/token", client)).status).not.toBe(429);
    // Better Auth keeps no installation-wide bucket for these paths: it would
    // count callers before they are authenticated, so anyone could fill it.
    expect(await bucket(libraryKey("/oauth2/token"))).toBe(0);
    await fill(libraryKey("/oauth2/token"), 1000);
    expect((await oauth("/oauth2/token", client)).status).not.toBe(429);
  });

  it("refused automation credentials keep their 401 however many arrive", async () => {
    const invented = () => `Bearer rp_${randomBytes(24).toString("base64url")}`;
    for (let index = 0; index < 250; index += 1)
      await expect(authenticate(invented())).rejects.toMatchObject({
        code: "AUTOMATION_AUTH_REQUIRED",
        status: 401,
      });
    // Nothing was counted before verification.
    const [{ rows } = { rows: 0 }] = await migrator
      .select({ rows: count() })
      .from(rateLimit)
      .where(like(rateLimit.key, "app:automation-auth%"));
    expect(rows).toBe(0);
  });
});

describe("C15 application windows and trusted proxy keys", () => {
  it("a daily application window survives Better Auth's cleanup, and stale rows still go", async () => {
    const organization = randomUUID();
    const daily = appKey("automation-media-daily", organization);
    const stale = appKey("synthetic-stale", unique());
    await fill(daily, 5, Date.now() - 2 * 60 * 60 * 1000);
    await fill(stale, 1, Date.now() - 25 * 60 * 60 * 1000);
    // A library window that has ended: the next request resets it and cleans up.
    await fill(libraryKey("/get-session"), 1, Date.now() - 61_000);
    const session = await routes.GET(
      new Request(`${origin}/api/auth/get-session`, { headers: { origin } }),
    );
    expect(session.status).toBe(200);
    expect(await bucket(libraryKey("/get-session"))).toBe(1);
    expect(await bucket(daily)).toBe(5);
    expect(await bucket(stale)).toBe(0);
    const { RequestLimiter } = await import("../../src/core/RequestLimiter");
    const limiter = new RequestLimiter(databases.db);
    await limiter.consume("automation-media-daily", organization, 200, 86400);
    expect(await bucket(daily)).toBe(6);
    await expect(
      limiter.consume("synthetic-too-long", organization, 1, 86401),
    ).rejects.toThrow("exceeds the retained window");
  });

  it("behind the trusted proxy keeps one application bucket per edge address under the same keys", async () => {
    const { RequestLimiter } = await import("../../src/core/RequestLimiter");
    const { VisitorLimits } =
      await import("../../src/core/auth/visitor_limits");
    const limits = new VisitorLimits(
      new RequestLimiter(databases.db),
      "trusted",
    );
    const scope = `trusted-check-${unique()}`;
    const quota = { scope, max: 1, window: 60 };
    const first = new Headers({
      "x-real-ip": "198.51.100.42",
      "x-forwarded-for": "203.0.113.1",
    });
    await limits.byAddress(first, quota);
    // A forged forwarding chain does not open a new bucket for the same edge address.
    first.set("x-forwarded-for", "203.0.113.2");
    await expect(limits.byAddress(first, quota)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
    await limits.byAddress(
      new Headers({ "x-real-ip": "198.51.100.43" }),
      quota,
    );
    expect(await bucket(appKey(scope, "198.51.100.42"))).toBe(2);
    expect(await bucket(appKey(scope, "198.51.100.43"))).toBe(1);
    await limits.byTarget("owner@example.test", [quota], quota);
    await limits.byInstallation(quota);
    expect(await bucket(appKey(scope, "owner@example.test"))).toBe(0);
    expect(await bucket(appKey(scope, "installation"))).toBe(0);
  });
});
