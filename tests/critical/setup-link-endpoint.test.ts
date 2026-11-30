import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SetupLinkFile } from "@/infrastructure/hosting/setup_link_file";

/*
 * C01 route boundary of "Email a new setup link" on shared hosting. The service's
 * claim replacement and identity rules run against the real database in
 * installation-link-cases.ts; here every data operation is a fixture.
 */

const origin = "http://127.0.0.1:3000";
const owner = "owner@rotapress-example.org";
const consume = vi.fn<(scope: string, identity: string, max: number, window?: number) => Promise<void>>(
  async () => undefined,
);
const isComplete = vi.fn(async () => false);
const requestLink = vi.fn<(email: string) => Promise<string>>(async () => "sent");
const scheduled: (() => Promise<void>)[] = [];

async function endpoint(sharedHosting = true) {
  vi.resetModules();
  vi.doMock("@/core/config", async () =>
    (await import("../support/config")).boundaryConfig(
      sharedHosting
        ? { ROTAPRESS_CRON_KEY_SHA256: "a".repeat(64), ROTAPRESS_DATA_DIR: "/home/cpuser/rotapress-data", ROTAPRESS_PROXY: "none" }
        : { ROTAPRESS_PROXY: "none" },
    ),
  );
  vi.doMock("@/composition/services", () => ({
    services: { limiter: { consume }, installation: { isComplete }, setupLinks: { request: requestLink } },
  }));
  // Next runs `after` work once the response is sent; the test runs it on demand.
  vi.doMock("next/server", async (original) => ({
    ...(await original<typeof import("next/server")>()),
    after: (work: () => Promise<void>) => scheduled.push(work),
  }));
  return (await import("../../src/app/api/setup/link/route")).POST;
}
const post = (body: unknown, headers: Record<string, string> = { origin, "content-type": "application/json" }) =>
  new Request(`${origin}/api/setup/link`, { method: "POST", headers, body: JSON.stringify(body) });
const rateLimited = async () => {
  const { DomainError } = await import("@/core/DomainError");
  return new DomainError("RATE_LIMITED", "Too many requests.", 429);
};
const runScheduled = async () => {
  for (const work of scheduled.splice(0)) await work();
};

afterEach(() => {
  scheduled.length = 0;
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("C01 setup link request endpoint", () => {
  it("exists only on shared hosting", async () => {
    const POST = await endpoint(false);
    const response = await POST(post({ email: owner }));
    expect(response.status).toBe(404);
    expect(consume).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(0);
  });

  it("answers every address the same way and does the work after the answer", async () => {
    const POST = await endpoint();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const answers = [];
    for (const [email, outcome] of [[owner, "sent"], ["stranger@rotapress-example.org", "ignored"]] as const) {
      requestLink.mockResolvedValueOnce(outcome);
      const before = requestLink.mock.calls.length;
      const response = await POST(post({ email }));
      answers.push({ status: response.status, body: await response.text(), cache: response.headers.get("cache-control") });
      // Nothing about the address is looked at before the answer.
      expect(requestLink).toHaveBeenCalledTimes(before);
      await runScheduled();
    }
    expect(answers[0]).toEqual({ status: 202, body: '{"requested":true}', cache: "no-store" });
    expect(answers[1]).toEqual(answers[0]);
    expect(requestLink.mock.calls).toEqual([[owner], ["stranger@rotapress-example.org"]]);
    // One-minute windows: Better Auth prunes rate-limit rows older than 60 s.
    expect(consume).toHaveBeenCalledWith("setup-link-requests", "127.0.0.1", 60, 60);
    expect(consume).toHaveBeenCalledWith("setup-link-address", owner, 5, 60);
    expect(consume.mock.calls.every(([, , , window]) => window !== undefined && window <= 60)).toBe(true);
    const logged = log.mock.calls.flat();
    expect(logged).toEqual([
      '{"event":"setup_link_requested","outcome":"sent"}',
      '{"event":"setup_link_requested","outcome":"ignored"}',
    ]);
    expect(logged.join(" ")).not.toContain("rotapress-example.org");
  });

  it("keeps failures out of the answer and the log", async () => {
    const POST = await endpoint();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    requestLink.mockRejectedValueOnce(new Error(`synthetic-private ${owner} https://club/setup#setup=${"x".repeat(43)}`));
    expect((await POST(post({ email: owner }))).status).toBe(202);
    await runScheduled();
    expect(log).toHaveBeenCalledWith('{"event":"setup_link_requested","outcome":"failed"}');
    expect(JSON.stringify(log.mock.calls)).not.toContain("synthetic-private");
  });

  it("lets no other address lock the owner out on shared hosting", async () => {
    const POST = await endpoint();
    vi.spyOn(console, "log").mockImplementation(() => {});
    const buckets = new Map<string, number>();
    consume.mockImplementation(async (scope, identity, max) => {
      const key = `${scope}:${identity}`;
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
      if (buckets.get(key)! > max) throw await rateLimited();
    });
    // Every visitor shares one client key here (ROTAPRESS_PROXY=none).
    for (let index = 0; index < 40; index++)
      expect((await POST(post({ email: `made-up-${index}@rotapress-example.org` }))).status).toBe(202);
    for (let attempt = 0; attempt < 5; attempt++)
      expect((await POST(post({ email: "stranger@rotapress-example.org" }))).status).toBe(202);
    expect((await POST(post({ email: "STRANGER@rotapress-example.org " }))).status).toBe(429);
    // The owner's own address still gets through, and any address is limited alike.
    expect((await POST(post({ email: owner }))).status).toBe(202);
    await runScheduled();
    expect(requestLink).toHaveBeenLastCalledWith(owner);
    // Only a flood far beyond normal use reaches the shared cap.
    buckets.set("setup-link-requests:127.0.0.1", 60);
    expect((await POST(post({ email: owner }))).status).toBe(429);
  });

  it("refuses other origins, invalid addresses, too many requests and a club that is set up", async () => {
    const POST = await endpoint();
    expect((await POST(post({ email: owner }, { origin: "https://elsewhere.example", "content-type": "application/json" }))).status).toBe(403);
    const invalid = await POST(post({ email: "not an email" }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "Enter the owner email address, for example owner@your-club.org." });
    expect((await POST(post({ email: owner, role: "owner" }))).status).toBe(400);
    consume.mockRejectedValueOnce(await rateLimited());
    const limited = await POST(post({ email: owner }));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error).toContain("Wait a minute");
    isComplete.mockResolvedValueOnce(true);
    const installed = await POST(post({ email: owner }));
    expect(installed.status).toBe(409);
    expect(scheduled).toHaveLength(0);
    expect(requestLink).not.toHaveBeenCalled();
  });
});

describe("C01 installer copy of the setup link", () => {
  it("is replaced by a private note that holds no link", async () => {
    const folder = mkdtempSync(join(tmpdir(), "rotapress-setup-link-"));
    try {
      const file = join(folder, "setup-link.txt");
      writeFileSync(file, `https://club.rotapress-example.org/setup#setup=${"y".repeat(43)}\n`, { mode: 0o600 });
      await new SetupLinkFile(folder, "https://club.rotapress-example.org").replaced(new Date("2026-11-30T14:05:00.000Z"));
      const note = readFileSync(file, "utf8");
      expect(note).toContain("replaced on 2026-11-30 at 14:05 UTC and no longer works");
      expect(note).toContain("https://club.rotapress-example.org/install");
      expect(note).not.toContain("#setup=");
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("keeps the last day's email attempts privately, as times only", async () => {
    const folder = mkdtempSync(join(tmpdir(), "rotapress-setup-link-"));
    try {
      const records = new SetupLinkFile(folder, "https://club.rotapress-example.org");
      expect(await records.attempts()).toEqual([]);
      const at = (iso: string) => new Date(iso);
      await records.attempted(at("2026-11-29T09:00:00.000Z"));
      await records.attempted(at("2026-11-30T08:00:00.000Z"));
      // A later process reads what an earlier one wrote; a day-old attempt is dropped.
      await new SetupLinkFile(folder, "https://club.rotapress-example.org").attempted(at("2026-11-30T09:30:00.000Z"));
      expect(await records.attempts()).toEqual([at("2026-11-30T08:00:00.000Z"), at("2026-11-30T09:30:00.000Z")]);
      const file = join(folder, "setup-link-emails.json");
      expect(Object.keys(JSON.parse(readFileSync(file, "utf8")))).toEqual(["attempts"]);
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
      writeFileSync(file, "not json");
      expect(await records.attempts()).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  // Creating symbolic links on Windows needs extra rights; CI runs this on Linux.
  it.skipIf(process.platform === "win32")("replaces a symbolic link itself and never writes through it", async () => {
    const folder = mkdtempSync(join(tmpdir(), "rotapress-setup-link-"));
    try {
      const elsewhere = join(folder, "elsewhere.txt");
      writeFileSync(elsewhere, "untouched", { mode: 0o600 });
      const file = join(folder, "setup-link.txt");
      symlinkSync(elsewhere, file);
      await new SetupLinkFile(folder, "https://club.rotapress-example.org").replaced(new Date("2026-11-30T14:05:00.000Z"));
      expect(readFileSync(elsewhere, "utf8")).toBe("untouched");
      expect(lstatSync(file).isSymbolicLink()).toBe(false);
      expect(readFileSync(file, "utf8")).toContain("no longer works");
      expect(statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
