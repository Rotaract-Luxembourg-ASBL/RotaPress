import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { upsert } from "@engine";
import { oauthResource } from "@schema/oauth";
import { openTestDatabases, type TestDatabases } from "../support/database";

vi.mock("@/core/config", async () => {
  const { runtimeConfiguration } =
    await import("../../src/core/runtime_configuration");
  const { testRuntimeEnvironment } = await import("../support/database");
  return {
    config: runtimeConfiguration({
      ...(await testRuntimeEnvironment()),
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    }),
    serverEmail: { remoteEnabled: false, localEnabled: false, connection: null },
  };
});

let databases: TestDatabases;
let closeRuntimeDatabase: (() => Promise<void>) | undefined;
beforeAll(async () => {
  databases = await openTestDatabases();
});
afterAll(async () => {
  await closeRuntimeDatabase?.();
  await databases?.close();
});

describe("C14 Better Auth starts on first use", () => {
  // Better Auth starts its plugins when an instance is created, and the OAuth
  // provider then reads and merges oauth_resource. An instance made at import
  // queried the database during `next build` and, in a job run that finished
  // first, kept that query running while the pool closed (an unhandled rejection).
  it("leaves the database alone on import and seeds the OAuth resource on first use", async () => {
    const { config } = await import("../../src/core/config");
    const resource = new URL("/api/mcp", config.APP_URL).href;
    const before = { name: "Synthetic before first use", allowedScopes: ["website:read"] };
    await upsert(
      databases.migrator,
      oauthResource,
      { id: `synthetic-startup-${randomBytes(8).toString("hex")}`, identifier: resource, ...before },
      { target: oauthResource.identifier, set: before },
    );
    const stored = async () =>
      (
        await databases.migrator
          .select({ name: oauthResource.name, allowedScopes: oauthResource.allowedScopes })
          .from(oauthResource)
          .where(eq(oauthResource.identifier, resource))
      )[0];
    // What a scheduled job run imports before it does any work.
    await import("../../src/composition/services");
    const { auth } = await import("../../src/core/auth/server");
    ({ closeDatabase: closeRuntimeDatabase } =
      await import("../../src/infrastructure/database/client"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await stored()).toEqual(before);
    await auth.$context;
    const { oauthOptions } = await import("../../src/core/auth/automation_oauth");
    expect(await stored()).toEqual({
      name: "RotaPress AI & API",
      allowedScopes: oauthOptions.scopes,
    });
  });
});
