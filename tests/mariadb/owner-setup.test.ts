import { createHash, randomBytes, randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type { Connection } from "mysql2/promise";
import type { Pool } from "mysql2";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as authSchema from "../../db/mariadb/schema/auth";
import { auditEntry, installation, membership, organization } from "../../db/mariadb/schema/club";
import { contentGeneration } from "../../db/mariadb/schema/content-generation";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import { sessionAuthenticationMethod } from "../../src/core/auth/session_policy";
import { emailCodePattern, emailCodePolicy } from "../../src/core/auth/email_code_policy";
import { authenticationRateRules } from "../../src/core/auth/visitor_limits";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import {
  createMariaDbDatabase,
  type MariaDbDatabase,
  type MariaDbTransaction,
} from "../../src/infrastructure/database/mariadb/client";
import { mariaDbTargets, openSession, resetFoundation, rows, uuidV4 } from "./harness";

const origin = "http://127.0.0.1:3000";
const identity = {
  name: "Fictional Community Club",
  tagline: "Synthetic MariaDB critical club",
  description: "",
  locale: "en" as const,
  timezone: "Europe/Luxembourg",
  accentColor: "#25636b",
};
let migrator: Connection;
let pool: Pool;
let db: MariaDbDatabase;
let installer: InstallationService<MariaDbTransaction>;
const codes = new Map<string, string>();

// Mirrors the persistence-relevant production options in src/core/auth/server.ts.
function createAuth() {
  return betterAuth({
    appName: "RotaPress",
    baseURL: origin,
    secret: randomBytes(32).toString("hex"),
    trustedOrigins: [origin],
    advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } },
    database: drizzleAdapter(db, { provider: "mysql", schema: authSchema, transaction: true }),
    emailAndPassword: { enabled: false },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
      additionalFields: {
        authMethod: { type: "string", input: false, defaultValue: "unknown" },
        authProviderVersion: { type: "string", input: false, returned: false, required: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (value, context) => ({
            data: { ...value, authMethod: sessionAuthenticationMethod(context), authProviderVersion: null },
          }),
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      // Shared hosting runs without a trusted proxy.
      customRules: authenticationRateRules("none"),
    },
    plugins: [
      emailOTP({
        otpLength: emailCodePolicy.length,
        expiresIn: emailCodePolicy.expiresInSeconds,
        allowedAttempts: emailCodePolicy.attempts,
        storeOTP: "hashed",
        async sendVerificationOTP({ email, otp }) {
          codes.set(email, otp);
        },
      }),
    ],
    logger: { disabled: true },
  });
}

function post(path: string, body: unknown) {
  return new Request(`${origin}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, "x-real-ip": "127.0.0.1" },
    body: JSON.stringify(body),
  });
}

async function prepareClaim(email: string) {
  const claim = randomBytes(32).toString("base64url");
  // The runtime account cannot create installation state; setup runs as the migrator.
  await migrator.query(
    "INSERT INTO installation (id, nominated_email, claim_hash, claim_expires_at) VALUES (1, ?, ?, ?)",
    [email, createHash("sha256").update(claim).digest("hex"), new Date(Date.now() + 60_000)],
  );
  return { ...identity, claim };
}

async function syntheticActor(label: string): Promise<TrustedActor> {
  const userId = randomUUID();
  const email = `${label}-${userId}@example.test`;
  await db.insert(authSchema.user).values({ id: userId, name: label, email, emailVerified: true });
  return { userId, email, emailVerified: true, sessionId: randomUUID(), authenticatedAt: new Date(), authMethod: "email-otp" };
}

beforeAll(async () => {
  const targets = await mariaDbTargets();
  migrator = await openSession(targets.migrator);
  ({ db, pool } = createMariaDbDatabase(targets.runtime, 5));
  installer = new InstallationService(new DatabaseInstallationStore(db));
});

beforeEach(async () => {
  codes.clear();
  await resetFoundation(migrator);
});

afterAll(async () => {
  await migrator?.end();
  await new Promise((done) => pool?.end(done));
});

describe("C01 protected owner setup on real MariaDB 11.4", () => {
  it("completes setup for a Better Auth email-code identity with a persisted session", async () => {
    const auth = createAuth();
    const email = `owner-${randomUUID()}@example.test`;
    const sent = await auth.handler(post("/email-otp/send-verification-otp", { email, type: "sign-in" }));
    expect(sent.status).toBe(200);
    const otp = codes.get(email);
    expect(otp).toMatch(emailCodePattern);
    const [stored] = await rows<{ value: string }>(migrator, "SELECT value FROM verification");
    expect(stored?.value).not.toContain(otp!);
    expect(await rows(migrator, "SELECT `key` FROM rate_limit")).not.toHaveLength(0);

    const signedIn = await auth.handler(post("/sign-in/email-otp", { email, otp }));
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    const current = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(current?.user).toMatchObject({ email, emailVerified: true });
    const [persisted] = await db.select().from(authSchema.session).where(eq(authSchema.session.id, current!.session.id));
    expect(persisted).toMatchObject({ userId: current!.user.id, authMethod: "email-otp" });
    expect(persisted!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    const owner: TrustedActor = {
      userId: current!.user.id,
      email,
      emailVerified: true,
      sessionId: current!.session.id,
      authenticatedAt: persisted!.createdAt,
      authMethod: "email-otp",
    };
    const claimInput = await prepareClaim(email);
    expect(await installer.acceptsClaim(claimInput.claim)).toBe(true);
    await installer.complete(owner, claimInput);
    expect(await installer.isComplete()).toBe(true);
    expect(await installer.acceptsClaim(claimInput.claim)).toBe(false);
    const [club] = await db.select().from(organization);
    expect(club?.id).toMatch(uuidV4);
    expect(await db.select().from(membership)).toMatchObject([{ userId: owner.userId, role: "owner", status: "approved" }]);
    expect(await db.select().from(contentGeneration)).toMatchObject([{ organizationId: club!.id }]);
    expect(await db.select().from(auditEntry)).toMatchObject([{ action: "installation.completed", targetId: club!.id }]);
  });

  it("requires the nominated verified identity and an unexpired claim; racing claims create one owner", async () => {
    const owner = await syntheticActor("owner");
    const other = await syntheticActor("other");
    const claimInput = await prepareClaim(owner.email);
    await expect(installer.complete(other, claimInput)).rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
    await expect(installer.complete({ ...owner, emailVerified: false }, claimInput))
      .rejects.toMatchObject({ code: "VERIFIED_IDENTITY_REQUIRED" });
    await expect(installer.complete(owner, { ...claimInput, role: "owner", organizationId: randomUUID() }))
      .rejects.toThrow();
    await db.update(installation).set({ claimExpiresAt: new Date(Date.now() - 1000) }).where(eq(installation.id, 1));
    await expect(installer.complete(owner, claimInput)).rejects.toMatchObject({ code: "SETUP_CLAIM_INVALID" });
    expect(await db.select().from(organization)).toHaveLength(0);
    await db.update(installation).set({ claimExpiresAt: new Date(Date.now() + 60_000) }).where(eq(installation.id, 1));
    const contenders = await Promise.allSettled([
      installer.complete(owner, claimInput),
      installer.complete(owner, claimInput),
    ]);
    expect(contenders.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(contenders.filter((result) => result.status === "rejected")).toMatchObject([
      { reason: { code: "SETUP_CLAIM_INVALID" } },
    ]);
    expect(await db.select().from(organization)).toHaveLength(1);
    expect(await db.select().from(membership)).toHaveLength(1);
    const [state] = await db.select().from(installation);
    expect(state).toMatchObject({ claimHash: null, claimExpiresAt: null });
    expect(state?.completedAt).toBeInstanceOf(Date);
  });

  it("rolls back every write when website setup is unavailable on this engine", async () => {
    const owner = await syntheticActor("owner");
    const claimInput = await prepareClaim(owner.email);
    await expect(installer.complete(owner, { ...claimInput, templateId: "rotaract-action" }))
      .rejects.toThrow("Website setup is unavailable.");
    expect(await db.select().from(organization)).toHaveLength(0);
    expect(await db.select().from(contentGeneration)).toHaveLength(0);
    const [state] = await db.select().from(installation);
    expect(state?.completedAt).toBeNull();
    expect(await installer.acceptsClaim(claimInput.claim)).toBe(true);
  });
});
