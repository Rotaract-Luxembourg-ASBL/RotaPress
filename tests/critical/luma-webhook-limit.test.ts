import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rateLimit } from "@schema/auth";
import { organization } from "@schema/club";
import { lumaWebhook } from "@schema/luma-webhooks";
import { limiterKey } from "../../src/core/RequestLimiter";
import { CredentialCipher } from "../../src/integrations/luma/CredentialCipher";
import {
  openTestDatabases,
  truncateCascade,
  type TestDatabases,
} from "../support/database";

/* The composed Luma receiver counts the club-wide limit, and only once signed. */

const keys = vi.hoisted(() => ({ encryption: "" }));
vi.mock("@/core/config", async () => {
  const { runtimeConfiguration } =
    await import("../../src/core/runtime_configuration");
  const { testRuntimeEnvironment } = await import("../support/database");
  const { randomBytes: random } = await import("node:crypto");
  keys.encryption = random(32).toString("hex");
  return {
    config: runtimeConfiguration({
      ...(await testRuntimeEnvironment()),
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: random(32).toString("hex"),
      INTEGRATION_ENCRYPTION_KEY: keys.encryption,
    }),
    serverEmail: { remoteEnabled: false, localEnabled: false, connection: null },
  };
});

function signed(secret: string, body: Buffer) {
  const timestamp = Math.floor(Date.now() / 1000);
  return `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex")}`;
}

let databases: TestDatabases;
let closeRuntimeDatabase: (() => Promise<void>) | undefined;
let services: typeof import("../../src/composition/services").services;
beforeAll(async () => {
  databases = await openTestDatabases();
  await truncateCascade(databases.migrator, [organization, rateLimit]);
  // The whole composed application: the first import compiles every service.
  ({ services } = await import("../../src/composition/services"));
  ({ closeDatabase: closeRuntimeDatabase } =
    await import("../../src/infrastructure/database/client"));
}, 120_000);
afterAll(async () => {
  await closeRuntimeDatabase?.();
  await databases?.close();
});

describe("C08 Luma webhook limit wiring", () => {
  it("counts a verified delivery against the installation limit and never an unsigned one", async () => {
    const organizationId = randomUUID();
    const id = randomUUID();
    const secret = `whsec_${randomBytes(32).toString("base64")}`;
    await databases.migrator
      .insert(organization)
      .values({ id: organizationId, name: "Synthetic Luma limit club" });
    await databases.migrator.insert(lumaWebhook).values({
      id,
      organizationId,
      enabled: true,
      eventTypes: ["guest.updated"],
      secret: new CredentialCipher(keys.encryption).seal(
        secret,
        `${organizationId}:${id}:webhook`,
      ),
    });
    const bucket = async () =>
      (
        await databases.migrator
          .select({ count: rateLimit.count })
          .from(rateLimit)
          .where(eq(rateLimit.key, limiterKey("luma-webhook", "installation")))
      )[0]?.count ?? 0;
    const consume = vi.spyOn(services.limiter, "consume");
    const body = Buffer.from(
      JSON.stringify({
        type: "guest.updated",
        data: { event: { id: "evt-synthetic-limit" } },
      }),
    );
    for (const signature of [null, signed("wrong-secret", body)])
      await expect(
        services.lumaWebhook.receive(id, signature, body),
      ).rejects.toMatchObject({ code: "WEBHOOK_SIGNATURE" });
    expect(consume).not.toHaveBeenCalled();
    expect(await bucket()).toBe(0);
    // Verified, so counted; the club's Luma connection is off, so it then pauses.
    await expect(
      services.lumaWebhook.receive(id, signed(secret, body), body),
    ).rejects.toMatchObject({ code: "WEBHOOK_PAUSED" });
    expect(consume).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledWith("luma-webhook", "installation", 120);
    expect(await bucket()).toBe(1);
  });
});
