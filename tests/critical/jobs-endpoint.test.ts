import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

/* The cron endpoint of shared Node hosting: key-only, bounded, no details. */

const key = randomBytes(32).toString("base64url");
const consume = vi.fn(async () => undefined);
const runScheduledJobs = vi.fn(
  async (_services: unknown, report: (summary: { event: string }) => void) =>
    report({ event: "synthetic_job_processed" }),
);

async function endpoint(hash: string | undefined) {
  vi.resetModules();
  vi.doMock("@/core/config", async () =>
    (await import("../support/config")).boundaryConfig({
      ROTAPRESS_CRON_KEY_SHA256: hash,
    }),
  );
  vi.doMock("@/composition/services", () => ({
    services: { limiter: { consume } },
  }));
  vi.doMock("@/composition/scheduled_jobs", () => ({ runScheduledJobs }));
  return (await import("../../src/app/api/jobs/route")).POST;
}
// The route's own module instance, after vi.resetModules().
const rateLimited = async () => {
  const { DomainError } = await import("@/core/DomainError");
  return new DomainError("RATE_LIMITED", "Too many requests.", 429);
};
const request = (authorization?: string) =>
  new Request("http://127.0.0.1:3000/api/jobs", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
const keyHash = createHash("sha256").update(key).digest("hex");

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("C15 cron endpoint for shared Node hosting", () => {
  it("does not exist without a configured cron key", async () => {
    const POST = await endpoint(undefined);
    const response = await POST(request(`Bearer ${key}`));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(runScheduledJobs).not.toHaveBeenCalled();
  });

  it("refuses missing, malformed and wrong keys under a rate limit", async () => {
    const POST = await endpoint(keyHash);
    for (const authorization of [
      undefined,
      key,
      `Basic ${key}`,
      `Bearer ${key}x`,
      `Bearer ${randomBytes(32).toString("base64url")}`,
    ]) {
      const response = await POST(request(authorization));
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
    }
    expect(consume).toHaveBeenCalledTimes(5);
    expect(consume).toHaveBeenCalledWith("cron-key", "global", 20);
    consume.mockRejectedValueOnce(await rateLimited());
    expect((await POST(request(`Bearer ${key}x`))).status).toBe(429);
    expect(runScheduledJobs).not.toHaveBeenCalled();
  });

  it("runs one bounded batch for the cron key and logs only summaries", async () => {
    const POST = await endpoint(keyHash);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const response = await POST(request(`Bearer ${key}`));
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(runScheduledJobs).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('{"event":"synthetic_job_processed"}');
    expect(consume).not.toHaveBeenCalled();
  });

  it("refuses an overlapping run and hides job failures", async () => {
    const POST = await endpoint(keyHash);
    let finish!: () => void;
    runScheduledJobs.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const first = POST(request(`Bearer ${key}`));
    await vi.waitFor(() => expect(runScheduledJobs).toHaveBeenCalledOnce());
    expect((await POST(request(`Bearer ${key}`))).status).toBe(409);
    finish();
    expect((await first).status).toBe(204);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    runScheduledJobs.mockRejectedValueOnce(
      new Error("synthetic-private-provider-response"),
    );
    const failed = await POST(request(`Bearer ${key}`));
    expect(failed.status).toBe(500);
    expect(await failed.text()).toBe("");
    expect(JSON.stringify(error.mock.calls)).not.toContain("synthetic-private");
  });
});
