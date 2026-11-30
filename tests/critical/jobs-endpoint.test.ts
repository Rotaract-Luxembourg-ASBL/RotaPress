import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduledTaskStatus } from "@/infrastructure/hosting/scheduled_runs";

/* The cron endpoint of shared Node hosting: key-only, bounded, no details. */

const key = randomBytes(32).toString("base64url");
const consume = vi.fn(async () => undefined);
const runScheduledJobs = vi.fn(
  async (_services: unknown, report: (summary: { event: string }) => void) =>
    report({ event: "synthetic_job_processed" }),
);

async function endpoint(hash: string | undefined, dataDirectory?: string) {
  vi.resetModules();
  vi.doMock("@/core/config", async () =>
    (await import("../support/config")).boundaryConfig({
      ROTAPRESS_CRON_KEY_SHA256: hash,
      ROTAPRESS_DATA_DIR: dataDirectory,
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

  it("records when the task last ran, privately and without details", async () => {
    const folder = mkdtempSync(join(tmpdir(), "rotapress-cron-"));
    try {
      const POST = await endpoint(keyHash, folder);
      vi.spyOn(console, "log").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect((await POST(request(`Bearer ${key}`))).status).toBe(204);
      const file = join(folder, "scheduled-jobs.json");
      const first = JSON.parse(readFileSync(file, "utf8"));
      expect(Object.keys(first).sort()).toEqual(["lastFinishedAt", "lastOutcome", "lastStartedAt", "lastSucceededAt"]);
      expect(first.lastOutcome).toBe("succeeded");
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
      runScheduledJobs.mockRejectedValueOnce(new Error("synthetic-private-provider-response"));
      expect((await POST(request(`Bearer ${key}`))).status).toBe(500);
      const second = JSON.parse(readFileSync(file, "utf8"));
      expect(second).toMatchObject({ lastOutcome: "failed", lastSucceededAt: first.lastSucceededAt });
      expect(readFileSync(file, "utf8")).not.toContain("synthetic-private");
      // A refused key records nothing.
      expect((await POST(request(`Bearer ${key}x`))).status).toBe(401);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(second);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("tells the owner whether the task runs", () => {
    const now = new Date("2026-11-29T12:00:00.000Z");
    const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
    expect(scheduledTaskStatus(null, now)).toMatchObject({ status: "attention", summary: "Waiting for the scheduled task's first run." });
    expect(scheduledTaskStatus(null, now).action).toContain("cron-command.txt");
    const recent = { lastStartedAt: at(3), lastFinishedAt: at(3), lastSucceededAt: at(3), lastOutcome: "succeeded" as const };
    expect(scheduledTaskStatus(recent, now)).toEqual({ status: "pass", summary: "The scheduled task last ran 3 minutes ago." });
    expect(scheduledTaskStatus({ ...recent, lastSucceededAt: at(90), lastFinishedAt: at(90) }, now)).toMatchObject({
      status: "attention", summary: "The scheduled task last ran 90 minutes ago; it should run every five minutes.",
    });
    expect(scheduledTaskStatus({ ...recent, lastOutcome: "failed" }, now)).toMatchObject({
      status: "attention", summary: "The last run, 3 minutes ago, did not finish.",
    });
  });
});
