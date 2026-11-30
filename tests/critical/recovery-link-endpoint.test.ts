import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecoveryLinkFiles } from "@/infrastructure/hosting/recovery_link_files";

/*
 * C01 route boundary of owner recovery by email on shared hosting. The service's
 * identity, link and claim rules run against the real database in
 * recovery-link-cases.ts and the scheduled task in tests/mariadb/owner-recovery;
 * here every data operation is a fixture.
 */

const origin = "http://127.0.0.1:3000";
const owner = "owner@rotapress-example.org";
const secret = "s".repeat(43);
const consume = vi.fn<(scope: string, identity: string, max: number, window?: number) => Promise<void>>(
  async () => undefined,
);
const full = vi.fn<(scope: string, identity: string, max: number, window?: number) => Promise<boolean>>(
  async () => false,
);
const isComplete = vi.fn(async () => true);
const requestLink = vi.fn<(email: string) => Promise<string>>(async () => "sent");
const start = vi.fn(async () => ({ state: "waiting" }));
const progress = vi.fn(async (_actor: unknown, link: boolean) => ({ state: "none", link }));
const complete = vi.fn(async () => undefined);
const scheduled: (() => Promise<void>)[] = [];
const signedIn = { userId: "owner-user", email: owner, emailVerified: true, sessionId: "session-1",
  authenticatedAt: new Date(), authMethod: "email-otp" as const };
let actor: typeof signedIn | null = null;

async function routes(available = true) {
  vi.resetModules();
  vi.doMock("@/core/config", async () =>
    (await import("../support/config")).boundaryConfig({ ROTAPRESS_PROXY: "none" }),
  );
  vi.doMock("@/composition/services", () => ({
    services: {
      limiter: { consume, full },
      installation: { isComplete },
      recoveryLinks: { available, request: requestLink, start, progress },
    },
  }));
  vi.doMock("@/core/auth/actor", () => ({ getActor: async () => actor }));
  vi.doMock("@/core/installation/RecoveryService", () => ({
    RecoveryService: class {
      complete = complete;
    },
  }));
  // Next runs `after` work once the response is sent; the test runs it on demand.
  vi.doMock("next/server", async (original) => ({
    ...(await original<typeof import("next/server")>()),
    after: (work: () => Promise<void>) => scheduled.push(work),
  }));
  return {
    link: (await import("../../src/app/api/recovery/link/route")).POST,
    open: (await import("../../src/app/api/recovery/link/open/route")).POST,
    progress: (await import("../../src/app/api/recovery/request/route")).GET,
    step: (await import("../../src/app/api/recovery/request/route")).POST,
  };
}
const json = { origin, "content-type": "application/json" };
const post = (path: string, body: unknown, headers: Record<string, string> = json) =>
  new Request(`${origin}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
const withLink = { ...json, cookie: `other=1; rotapress_recovery=${secret}` };
const rateLimited = async () => {
  const { DomainError } = await import("@/core/DomainError");
  return new DomainError("RATE_LIMITED", "Too many requests.", 429);
};
const runScheduled = async () => {
  for (const work of scheduled.splice(0)) await work();
};

afterEach(() => {
  scheduled.length = 0;
  actor = null;
  vi.resetAllMocks();
  vi.restoreAllMocks();
  isComplete.mockResolvedValue(true);
  full.mockResolvedValue(false);
});

describe("C01 owner recovery link request endpoint", () => {
  it("exists only on shared hosting", async () => {
    const { link, open, progress: read, step } = await routes(false);
    actor = signedIn;
    expect((await link(post("/api/recovery/link", { email: owner }))).status).toBe(404);
    expect((await open(post("/api/recovery/link/open", { link: secret }))).status).toBe(404);
    expect((await read(new Request(`${origin}/api/recovery/request`))).status).toBe(404);
    expect((await step(post("/api/recovery/request", { step: "start" }, withLink))).status).toBe(404);
    expect(consume).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(0);
  });

  it("answers every address the same way, does the work after the answer and logs no address", async () => {
    const { link } = await routes();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const answers = [];
    for (const [email, outcome] of [[owner, "sent"], ["stranger@rotapress-example.org", "ignored"]] as const) {
      requestLink.mockResolvedValueOnce(outcome);
      const before = requestLink.mock.calls.length;
      const response = await link(post("/api/recovery/link", { email }));
      answers.push({ status: response.status, body: await response.text(), cache: response.headers.get("cache-control"),
        cookie: response.headers.get("set-cookie") });
      // Nothing about the address is looked at before the answer.
      expect(requestLink).toHaveBeenCalledTimes(before);
      await runScheduled();
    }
    expect(answers[0]).toEqual({ status: 202, body: '{"requested":true}', cache: "no-store", cookie: null });
    expect(answers[1]).toEqual(answers[0]);
    expect(requestLink.mock.calls).toEqual([[owner], ["stranger@rotapress-example.org"]]);
    expect(log.mock.calls.flat()).toEqual([
      '{"event":"owner_recovery_link_requested","outcome":"sent"}',
      '{"event":"owner_recovery_link_requested","outcome":"ignored"}',
    ]);
    // A failure stays out of the answer and the log too.
    requestLink.mockRejectedValueOnce(new Error(`synthetic-private ${owner} ${origin}/recovery#recovery=${secret}`));
    expect((await link(post("/api/recovery/link", { email: owner }))).status).toBe(202);
    await runScheduled();
    expect(log).toHaveBeenLastCalledWith('{"event":"owner_recovery_link_requested","outcome":"failed"}');
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/synthetic-private|rotapress-example\.org|#recovery=/u);
  });

  it("limits each address and caps a flood without ever keying on the shared client address", async () => {
    const { link } = await routes();
    vi.spyOn(console, "log").mockImplementation(() => {});
    const buckets = new Map<string, number>();
    const key = (scope: string, identity: string) => `${scope}:${identity}`;
    consume.mockImplementation(async (scope, identity, max) => {
      buckets.set(key(scope, identity), (buckets.get(key(scope, identity)) ?? 0) + 1);
      if (buckets.get(key(scope, identity))! > max) throw await rateLimited();
    });
    full.mockImplementation(async (scope, identity, max) => (buckets.get(key(scope, identity)) ?? 0) >= max);
    for (let attempt = 0; attempt < 5; attempt++)
      expect((await link(post("/api/recovery/link", { email: "stranger@rotapress-example.org" }))).status).toBe(202);
    expect((await link(post("/api/recovery/link", { email: " STRANGER@rotapress-example.org" }))).status).toBe(429);
    // The refused address did not count against the club's cap, and the owner gets through.
    expect(buckets.get("owner-recovery-requests:installation")).toBe(5);
    expect((await link(post("/api/recovery/link", { email: owner }))).status).toBe(202);
    await runScheduled();
    expect(requestLink).toHaveBeenLastCalledWith(owner);
    // Only a flood far beyond normal use reaches the cap, which refuses before counting an address.
    buckets.set("owner-recovery-requests:installation", 60);
    const before = buckets.get(`owner-recovery-address:${owner}`);
    expect((await link(post("/api/recovery/link", { email: owner }))).status).toBe(429);
    expect(buckets.get(`owner-recovery-address:${owner}`)).toBe(before);
    const identities = [...consume.mock.calls, ...full.mock.calls].map(([, identity]) => identity);
    expect(identities).not.toContain("127.0.0.1");
    expect([...consume.mock.calls, ...full.mock.calls].every(([, , , window]) => window === 60)).toBe(true);
  });

  it("refuses other origins, invalid addresses and a club that is not set up", async () => {
    const { link } = await routes();
    expect((await link(post("/api/recovery/link", { email: owner }, { origin: "https://elsewhere.example", "content-type": "application/json" }))).status).toBe(403);
    const invalid = await link(post("/api/recovery/link", { email: "not an email" }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "Enter the owner email address, for example owner@your-club.org." });
    expect((await link(post("/api/recovery/link", { email: owner, role: "owner" }))).status).toBe(400);
    isComplete.mockResolvedValueOnce(false);
    expect((await link(post("/api/recovery/link", { email: owner }))).status).toBe(409);
    expect(scheduled).toHaveLength(0);
    expect(requestLink).not.toHaveBeenCalled();
  });
});

describe("C01 opening a recovery link", () => {
  it("moves the link into a private cookie for the recovery requests only, without looking anything up", async () => {
    const { open } = await routes();
    const response = await open(post("/api/recovery/link/open", { link: secret }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ opened: true });
    expect(response.headers.get("set-cookie")).toBe(
      `rotapress_recovery=${secret}; Path=/api/recovery; HttpOnly; SameSite=Strict; Max-Age=3600`,
    );
    for (const link of ["short", `${secret}!`, `${secret}x`]) {
      const refused = await open(post("/api/recovery/link/open", { link }));
      expect(refused.status).toBe(400);
      expect(refused.headers.get("set-cookie")).toBeNull();
    }
    expect((await open(post("/api/recovery/link/open", { link: secret }, { origin: "https://elsewhere.example", "content-type": "application/json" }))).status).toBe(403);
    expect(consume).not.toHaveBeenCalled();
    expect(full).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
  });
});

describe("C01 confirming and finishing a recovery by email", () => {
  it("needs a current sign-in, and the opened link from this browser to start", async () => {
    const { progress: read, step } = await routes();
    expect((await read(new Request(`${origin}/api/recovery/request`, { headers: { cookie: `rotapress_recovery=${secret}` } }))).status).toBe(401);
    expect((await step(post("/api/recovery/request", { step: "start" }, withLink))).status).toBe(401);
    expect(start).not.toHaveBeenCalled();
    actor = signedIn;
    const reading = await read(new Request(`${origin}/api/recovery/request`, { headers: { cookie: `rotapress_recovery=${secret}` } }));
    expect(await reading.json()).toEqual({ state: "none", link: true });
    await read(new Request(`${origin}/api/recovery/request`));
    expect(progress).toHaveBeenLastCalledWith(signedIn, false);
    const without = await step(post("/api/recovery/request", { step: "start" }));
    expect(without.status).toBe(409);
    expect(start).not.toHaveBeenCalled();
    expect((await step(post("/api/recovery/request", { step: "start" }, withLink))).status).toBe(200);
    expect(start).toHaveBeenCalledWith(signedIn, secret);
    expect(consume).toHaveBeenCalledWith("owner-recovery-start", "owner-user", 5, 60);
    expect((await step(post("/api/recovery/request", { step: "revoke" }, withLink))).status).toBe(400);
  });

  it("forgets a link that can no longer be used", async () => {
    const { step } = await routes();
    actor = signedIn;
    const { DomainError } = await import("@/core/DomainError");
    start.mockRejectedValueOnce(new DomainError("RECOVERY_LINK_INVALID", "This recovery link has expired.", 409));
    const refused = await step(post("/api/recovery/request", { step: "start" }, withLink));
    expect(refused.status).toBe(409);
    expect(refused.headers.get("set-cookie")).toContain("rotapress_recovery=; Path=/api/recovery; HttpOnly; SameSite=Strict; Max-Age=0");
    start.mockRejectedValueOnce(new DomainError("RECOVERY_TASK_MISSING", "Add the update task.", 409));
    const missing = await step(post("/api/recovery/request", { step: "start" }, withLink));
    expect(missing.status).toBe(409);
    expect(missing.headers.get("set-cookie")).toBeNull();
  });

  it("finishes only an issued recovery, with the link's secret as the claim, then forgets the link", async () => {
    const { step } = await routes();
    actor = signedIn;
    progress.mockResolvedValueOnce({ state: "waiting", link: true });
    const early = await step(post("/api/recovery/request", { step: "finish" }, withLink));
    expect(early.status).toBe(409);
    expect((await early.json()).error).toContain("still waiting");
    expect(complete).not.toHaveBeenCalled();
    progress.mockResolvedValueOnce({ state: "ready", link: true });
    const finished = await step(post("/api/recovery/request", { step: "finish" }, withLink));
    expect(finished.status).toBe(200);
    expect(await finished.json()).toEqual({ recovered: true });
    expect(complete).toHaveBeenCalledWith(signedIn, { claim: secret });
    expect(finished.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(consume).toHaveBeenCalledWith("recovery", "owner-user", 5);
  });
});

describe("C01 recovery link records in the data folder", () => {
  const folder = () => mkdtempSync(join(tmpdir(), "rotapress-recovery-"));
  const hash = "a".repeat(64);

  it("hold hashes, identifiers and times only, privately", async () => {
    const directory = folder();
    try {
      const records = new RecoveryLinkFiles(directory);
      expect(await records.links()).toEqual({ links: [], attempts: [] });
      const at = new Date("2026-11-30T09:00:00.000Z");
      await records.saveLinks({ links: [{ hash, userId: "owner-user", expiresAt: at }], attempts: [at] });
      await records.request({ id: "11111111-1111-4111-8111-111111111111", userId: "owner-user", claimHash: hash,
        keepSessionId: "session-1", requestedAt: at });
      expect(await new RecoveryLinkFiles(directory).links()).toEqual({
        links: [{ hash, userId: "owner-user", expiresAt: at }], attempts: [at] });
      expect(await records.pendingRequest()).toMatchObject({ userId: "owner-user", claimHash: hash, requestedAt: at });
      for (const name of readdirSync(directory)) {
        const text = readFileSync(join(directory, name), "utf8");
        expect(text).not.toMatch(/@|recovery=/u);
        if (process.platform !== "win32") expect(statSync(join(directory, name)).mode & 0o777).toBe(0o600);
      }
      writeFileSync(join(directory, "owner-recovery-links.json"), "not json");
      writeFileSync(join(directory, "owner-recovery-request.json"), JSON.stringify({ format: 1, userId: "x" }));
      writeFileSync(join(directory, "owner-recovery-status.json"), JSON.stringify({ format: 2 }));
      expect(await records.links()).toEqual({ links: [], attempts: [] });
      expect(await records.pendingRequest()).toBeNull();
      expect(await records.result()).toBeNull();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  // Creating symbolic links on Windows needs extra rights; CI runs this on Linux.
  it.skipIf(process.platform === "win32")("replaces a symbolic link itself and never writes through it", async () => {
    const directory = folder();
    try {
      const elsewhere = join(directory, "elsewhere.json");
      writeFileSync(elsewhere, "untouched", { mode: 0o600 });
      const file = join(directory, "owner-recovery-request.json");
      symlinkSync(elsewhere, file);
      await new RecoveryLinkFiles(directory).request({ id: "11111111-1111-4111-8111-111111111111", userId: "owner-user",
        claimHash: hash, keepSessionId: "session-1", requestedAt: new Date() });
      expect(readFileSync(elsewhere, "utf8")).toBe("untouched");
      expect(lstatSync(file).isSymbolicLink()).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
