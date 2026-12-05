import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { upsert } from "@engine";
import { oauthResource } from "@schema/oauth";
import { openTestDatabases, type TestDatabases } from "../support/database";
import type { ConnectionRelay } from "../support/connection-relay";

// Read by the hoisted mocks: the relay every runtime connection goes through, and
// how many Better Auth instances were created.
const state = vi.hoisted(() => ({
  relay: undefined as ConnectionRelay | undefined,
  instances: 0,
}));

vi.mock("better-auth", async (importOriginal) => {
  const original = await importOriginal<typeof import("better-auth")>();
  const betterAuth = ((options: Parameters<typeof original.betterAuth>[0]) => {
    state.instances += 1;
    return original.betterAuth(options);
  }) as typeof original.betterAuth;
  return { ...original, betterAuth };
});

vi.mock("@/core/config", async () => {
  const { runtimeConfiguration } =
    await import("../../src/core/runtime_configuration");
  const { testRuntimeEnvironment } = await import("../support/database");
  const { startConnectionRelay } = await import("../support/connection-relay");
  const environment = await testRuntimeEnvironment();
  state.relay ??= await startConnectionRelay(environment.DATABASE_URL);
  return {
    config: runtimeConfiguration({
      ...environment,
      DATABASE_URL: state.relay.url,
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    }),
    serverEmail: { remoteEnabled: false, localEnabled: false, connection: null },
  };
});

const runtimeHandle = globalThis as typeof globalThis & { rotapressDatabase?: unknown };
let databases: TestDatabases;

/** Ends the runtime pool so the next import of the client opens a new one. */
async function closeRuntimeDatabase() {
  if (!runtimeHandle.rotapressDatabase) return;
  const { closeDatabase } = await import("../../src/infrastructure/database/client");
  await closeDatabase();
  delete runtimeHandle.rotapressDatabase;
}

beforeAll(async () => {
  databases = await openTestDatabases();
});
afterAll(async () => {
  await closeRuntimeDatabase();
  await state.relay?.close();
  await databases?.close();
});

describe("C14 Better Auth starts on first use", () => {
  // Better Auth starts its plugins when an instance is created, and the OAuth
  // provider then reads and merges oauth_resource. An instance made at import
  // queried the database during `next build` and, in a job run that finished
  // first, kept that query running while the pool closed (an unhandled rejection).
  it("opens no database connection on import and seeds the OAuth resource on first use", async () => {
    const { config } = await import("../../src/core/config");
    const identifier = new URL("/api/mcp", config.APP_URL).href;
    const before = { name: "Synthetic before first use", allowedScopes: ["website:read"] };
    await upsert(
      databases.migrator,
      oauthResource,
      { id: `synthetic-startup-${randomBytes(8).toString("hex")}`, identifier, ...before },
      { target: oauthResource.identifier, set: before },
    );
    const stored = async () =>
      (
        await databases.migrator
          .select({ name: oauthResource.name, allowedScopes: oauthResource.allowedScopes })
          .from(oauthResource)
          .where(eq(oauthResource.identifier, identifier))
      )[0];
    // What a scheduled job run and `next build` load before any request.
    await import("../../src/composition/services");
    const { auth } = await import("../../src/core/auth/server");
    // Deterministic: an instance created while the modules load would count here.
    expect(state.instances).toBe(0);
    // Anything else that connects while loading reaches the relay within a few turns.
    for (let turn = 0; turn < 5; turn++)
      await new Promise((resolve) => setImmediate(resolve));
    expect(state.relay?.opened()).toBe(0);
    expect(await stored()).toEqual(before);

    await auth.$context;
    expect(state.instances).toBe(1);
    expect(state.relay?.opened()).toBeGreaterThan(0);
    const { oauthOptions } = await import("../../src/core/auth/automation_oauth");
    expect(await stored()).toEqual({
      name: "RotaPress AI & API",
      allowedScopes: oauthOptions.scopes,
    });
  });

  it("retries a start that failed while the database was unavailable", async () => {
    await closeRuntimeDatabase();
    vi.resetModules();
    const relay = state.relay;
    if (!relay) throw new Error("The connection relay did not start.");
    const { auth } = await import("../../src/core/auth/server");
    const instances = state.instances;
    relay.refuse(true);
    await expect(auth.$context).rejects.toThrow();
    expect(state.instances).toBe(instances + 1);

    // The failed instance is not kept: the next use starts a new one.
    relay.refuse(false);
    await expect(auth.$context).resolves.toBeDefined();
    expect(state.instances).toBe(instances + 2);
    await auth.$context;
    expect(state.instances).toBe(instances + 2);
  });
});
