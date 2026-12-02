import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError, type AuthorizationService, type TrustedActor } from "@/core/authorization/AuthorizationService";
import type { AuditRepository } from "@/core/audit/AuditRepository";
import { UpdateService } from "@/core/installation/UpdateService";
import type { Database } from "@/infrastructure/database/client";
import { UpdateCheck } from "@/infrastructure/hosting/update_check";
import { UpdateFiles } from "@/infrastructure/hosting/update_files";
import { signManifest } from "../../scripts/release/update_manifest.mjs";
import { acquireUpdateLock } from "../../scripts/release/update_state.mjs";

/*
 * C15 Check for updates from Settings → Updates: the website asks the release feed
 * named in the installed release, verifies the signed manifest with the release's
 * own keys, and writes the same lastCheck / available fields as the update task,
 * under the update lock. No address comes from the browser; nothing real is fetched.
 */

const commit = "0123456789ab".padEnd(40, "c");
const releaseName = `rotapress-0.2.0-${commit.slice(0, 12)}-mariadb`;
const manifestUrl = "https://github.com/example/rotapress/releases/latest/download/rotapress-mariadb-update.json";
let trusted: KeyObject;
let stranger: KeyObject;
let publicEntry: { id: string; publicKey: string };
let work: string;
let data: string;
let release: string;

beforeAll(() => {
  const pair = generateKeyPairSync("ed25519");
  trusted = pair.privateKey;
  stranger = generateKeyPairSync("ed25519").privateKey;
  publicEntry = { id: "rotapress-test-1", publicKey: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "rotapress-update-check-"));
  data = join(work, "rotapress-data");
  release = join(work, "rotapress", "releases", releaseName);
  mkdirSync(data, { recursive: true });
  mkdirSync(join(release, "app", "scripts", "release"), { recursive: true });
  writeFileSync(join(work, "rotapress", "current.json"), JSON.stringify({ release: releaseName }));
  writeFileSync(join(release, "RELEASE.json"), JSON.stringify({
    name: releaseName, version: "0.2.0", commit, engine: "mariadb", migrations: ["0000_base"],
    updates: { repository: "example/rotapress" },
  }));
  writeFileSync(join(release, "app", "scripts", "release", "update-keys.json"), JSON.stringify({ keys: [publicEntry] }));
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

function signed(version: string, key = trusted, keyId = "rotapress-test-1") {
  const versionCommit = version === "0.2.0" ? commit : "fedcba987654".padEnd(40, "d");
  const name = `rotapress-${version}-${versionCommit.slice(0, 12)}-mariadb`;
  return signManifest({
    format: "rotapress-update/1", engine: "mariadb", channel: "stable", version, commit: versionCommit, name,
    archive: `${name}.tar.gz`, tag: `v${version}`, size: 1000, unpackedSize: 2000, sha256: "a".repeat(64),
    node: ">=20", migrations: ["0000_base", "0001_next"], publishedAt: "2026-12-01T10:00:00.000Z",
  }, key, keyId);
}

/** A stand-in for GitHub Releases that records every address it is asked for. */
function feed(body: string | (() => Promise<Response>)) {
  return vi.fn(async (url: Parameters<typeof fetch>[0]) => {
    expect(url instanceof Request ? url.url : String(url)).toBe(manifestUrl);
    return typeof body === "string" ? new Response(body) : body();
  });
}

const status = () => JSON.parse(readFileSync(join(data, "update-status.json"), "utf8"));
/** Drops the last answer, so the next check asks the feed instead of reusing it. */
const forget = () => writeFileSync(join(data, "update-status.json"), JSON.stringify({ ...status(), lastCheck: undefined }));
const lockFiles = () => ({ updateLock: join(data, "update.lock") });
const checker = (fetchFn: typeof fetch, options: ConstructorParameters<typeof UpdateCheck>[2] = {}) =>
  new UpdateCheck(data, release, { fetchFn, lockWaitMs: 0, ...options });

describe("C15 Check for updates from the website", () => {
  it("shows a newer signed version at once and records it like the update task", async () => {
    const fetchFn = feed(signed("0.3.0"));
    expect(await checker(fetchFn).run()).toEqual({ outcome: "available", message: "RotaPress 0.3.0 is available." });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(status()).toMatchObject({
      format: 1,
      lastCheck: { outcome: "available", source: "website" },
      available: { version: "0.3.0", notesUrl: "https://github.com/example/rotapress/releases/tag/v0.3.0" },
    });
    expect(readFileSync(join(data, "update-status.json"), "utf8")).not.toContain("0001_next");
  });

  it("says up to date when the feed publishes the installed build", async () => {
    expect((await checker(feed(signed("0.2.0"))).run()).outcome).toBe("current");
    expect(status()).toMatchObject({ lastCheck: { outcome: "current" }, available: null });
  });

  it("refuses a manifest signed with a key the release does not trust, and names no version", async () => {
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, available: { version: "0.2.9" } }));
    const answer = await checker(feed(signed("0.3.0", stranger, "rotapress-other-1"))).run();
    expect(answer).toMatchObject({ outcome: "refused", message: expect.stringMatching(/key this installation does not trust/u) });
    expect(status()).toMatchObject({ lastCheck: { outcome: "refused", source: "website" }, available: null });
    expect(JSON.stringify(status())).not.toContain("0.3.0");
    // Another key under the trusted name, or no signature at all, fails the same way.
    forget();
    expect((await checker(feed(signed("0.3.0", stranger))).run()).message).toMatch(/signature is not valid/u);
    const unsigned = JSON.parse(signed("0.3.0")).manifest;
    forget();
    expect(await checker(feed(unsigned)).run()).toMatchObject({ outcome: "refused", message: expect.stringMatching(/unknown format/u) });
    expect(JSON.stringify(status())).not.toContain("0.3.0");
  });

  it("refuses a manifest changed after signing", async () => {
    const envelope = JSON.parse(signed("0.3.0"));
    envelope.manifest = envelope.manifest.replace('"0.3.0"', '"0.4.0"');
    const answer = await checker(feed(JSON.stringify(envelope))).run();
    expect(answer).toMatchObject({ outcome: "refused", message: expect.stringMatching(/signature is not valid/u) });
    expect(status().available).toBeNull();
  });

  it("gives up after its time limit", async () => {
    const hanging = vi.fn((_url: URL | string, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    const answer = await checker(hanging as unknown as typeof fetch, { timeoutMs: 50 }).run();
    expect(answer).toMatchObject({ outcome: "failed", message: expect.stringMatching(/could not reach github\.com\/example\/rotapress/u) });
    expect(status()).toMatchObject({ lastCheck: { outcome: "failed" }, available: null });
  });

  it("stops reading an answer larger than a manifest", async () => {
    const answer = await checker(feed("x".repeat(70_000))).run();
    expect(answer).toMatchObject({ outcome: "failed", message: "The update information is larger than expected." });
    expect(status().available).toBeNull();
  });

  it("runs one check at a time: a second caller shares the answer", async () => {
    let answer!: (response: Response) => void;
    const fetchFn = feed(() => new Promise<Response>((done) => (answer = done)));
    const check = checker(fetchFn);
    const [first, second] = [check.run(), check.run()];
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    answer(new Response(signed("0.3.0")));
    expect(await first).toEqual(await second);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("reuses an answer another website process wrote seconds ago", async () => {
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1,
      lastCheck: { at: new Date(Date.now() - 5_000).toISOString(), outcome: "current", message: "RotaPress 0.2.0 is the latest version." } }));
    const fetchFn = feed(signed("0.3.0"));
    expect(await checker(fetchFn).run()).toMatchObject({ outcome: "current" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("leaves the status to an update task or backup that holds the lock", async () => {
    const before = JSON.stringify({ format: 1, running: { version: "0.3.0", step: "download", startedAt: new Date().toISOString() } });
    writeFileSync(join(data, "update-status.json"), before);
    writeFileSync(join(data, "update.lock"), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString() }));
    const fetchFn = feed(signed("0.3.0"));
    expect((await checker(fetchFn, { lockWaitMs: 5_000 }).run()).outcome).toBe("busy");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(readFileSync(join(data, "update-status.json"), "utf8")).toBe(before);
    // The lock is left to its holder.
    expect(JSON.parse(readFileSync(join(data, "update.lock"), "utf8")).pid).toBe(process.pid);
  });

  it("names a backup in progress as busy", async () => {
    writeFileSync(join(data, "backup-status.json"), JSON.stringify({ running: { startedAt: new Date().toISOString() } }));
    const held = acquireUpdateLock(lockFiles());
    expect(await checker(feed(signed("0.3.0")), { lockWaitMs: 5_000 }).run())
      .toMatchObject({ outcome: "busy", message: expect.stringMatching(/backup/u) });
    held?.release();
  });

  it("waits out the update task's own short check instead of saying busy", async () => {
    const held = acquireUpdateLock(lockFiles());
    const sleep = vi.fn(async () => held?.release());
    const fetchFn = feed(signed("0.3.0"));
    expect((await checker(fetchFn, { lockWaitMs: 5_000, sleep }).run()).outcome).toBe("available");
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("answers with the check another process just recorded when the lock stays taken", async () => {
    const held = acquireUpdateLock(lockFiles());
    const fetchFn = feed(signed("0.3.0"));
    expect(await checker(fetchFn).run()).toMatchObject({ outcome: "busy", message: expect.stringMatching(/checking for updates already/u) });
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1,
      lastCheck: { at: new Date().toISOString(), outcome: "current", message: "RotaPress 0.2.0 is the latest version." } }));
    expect(await checker(fetchFn).run()).toEqual({ outcome: "current", message: "RotaPress 0.2.0 is the latest version.", reused: true });
    expect(fetchFn).not.toHaveBeenCalled();
    held?.release();
  });

  it("decides with the update task's Node.js version when it has recorded one", async () => {
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1, node: "v18.20.0" }));
    expect(await checker(feed(signed("0.3.0"))).run())
      .toMatchObject({ outcome: "refused", message: expect.stringMatching(/needs Node\.js >=20; the scheduled task runs v18\.20\.0/u) });
  });

  it("releases the lock after checking", async () => {
    await checker(feed(signed("0.2.0"))).run();
    expect(() => readFileSync(join(data, "update.lock"))).toThrow();
  });

  it("refuses without asking anyone when the release trusts no key", async () => {
    writeFileSync(join(release, "app", "scripts", "release", "update-keys.json"), JSON.stringify({ keys: [] }));
    const fetchFn = feed(signed("0.3.0"));
    expect(await checker(fetchFn).run()).toMatchObject({ outcome: "refused", message: expect.stringMatching(/no update signing key/u) });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(status().lastCheck).toMatchObject({ local: true });
  });
});

describe("C15 Check for updates in UpdateService", () => {
  const owner = ["settings.manage", "ownership.manage"];
  const actor = { userId: "user-1", email: "owner@club.example.org", emailVerified: true, sessionId: "s",
    authenticatedAt: new Date(), authMethod: "email-otp" } as TrustedActor;
  const record = vi.fn(async () => undefined);
  function service(capabilities: string[], check: UpdateCheck) {
    const authorization = {
      require: vi.fn(async (_actor: TrustedActor, capability: string) => {
        if (!capabilities.includes(capability)) throw new DomainError("FORBIDDEN", "Not allowed.", 403);
        return { organizationId: "org-1", membershipId: "m-1", role: "owner", capabilities };
      }),
    } as unknown as AuthorizationService;
    return new UpdateService({} as Database, authorization, new UpdateFiles(data, release),
      { record } as unknown as AuditRepository, () => new Date(), check);
  }
  afterEach(() => record.mockClear());

  it("answers the owner's check in the same request, audited, without a request file", async () => {
    const result = await service(owner, checker(feed(signed("0.3.0")))).request(actor, { action: "check" });
    expect(result).toMatchObject({ check: { outcome: "available" }, available: { version: "0.3.0" } });
    expect(() => readFileSync(join(data, "update-request.json"))).toThrow();
    expect(record).toHaveBeenCalledWith({}, expect.objectContaining({ action: "update.check_requested", actorUserId: "user-1" }));
  });

  it("checks on opening only when the last check is over an hour old", async () => {
    const fetchFn = feed(signed("0.3.0"));
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1,
      lastCheck: { at: new Date(Date.now() - 30 * 60_000).toISOString(), outcome: "current", message: "Up to date." } }));
    expect(await service(owner, checker(fetchFn)).request(actor, { action: "check", stale: true })).not.toHaveProperty("check");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    writeFileSync(join(data, "update-status.json"), JSON.stringify({ format: 1,
      lastCheck: { at: new Date(Date.now() - 61 * 60_000).toISOString(), outcome: "current", message: "Up to date." } }));
    expect(await service(owner, checker(fetchFn)).request(actor, { action: "check", stale: true }))
      .toMatchObject({ check: { outcome: "available" } });
  });

  it("reuses a failed answer for repeated clicks without asking or auditing again", async () => {
    const fetchFn = feed("x".repeat(70_000));
    const owned = service(owner, checker(fetchFn));
    expect((await owned.request(actor, { action: "check" })).check).toMatchObject({ outcome: "failed" });
    expect(await owned.request(actor, { action: "check" })).toMatchObject({ check: { outcome: "failed" } });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("refuses administrators and any address from the browser", async () => {
    const fetchFn = feed(signed("0.3.0"));
    await expect(service(["settings.manage"], checker(fetchFn)).request(actor, { action: "check" })).rejects.toThrow(DomainError);
    await expect(service(owner, checker(fetchFn)).request(actor, { action: "check", feed: "https://evil.example" })).rejects.toThrow();
    await expect(service(owner, checker(fetchFn)).request(actor, { action: "update", stale: true })).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("C15 The update lock", () => {
  const old = new Date(Date.now() - 3 * 60 * 60_000).toISOString();

  it("takes over a lock whose process ended or stopped renewing it, once", () => {
    for (const holder of [{ pid: 2_147_483_000, heartbeatAt: new Date().toISOString() }, { pid: process.pid, heartbeatAt: old }, "{"]) {
      writeFileSync(join(data, "update.lock"), typeof holder === "string" ? holder : JSON.stringify({ ...holder, token: "gone" }));
      const lock = acquireUpdateLock(lockFiles());
      expect(lock).not.toBeNull();
      expect(acquireUpdateLock(lockFiles())).toBeNull();
      lock?.release();
    }
    expect(readdirSync(data)).toEqual([]);
  });

  it("lets only its holder renew or remove it", () => {
    const lock = acquireUpdateLock(lockFiles());
    const other = JSON.stringify({ pid: process.pid, token: "other", heartbeatAt: new Date().toISOString() });
    writeFileSync(join(data, "update.lock"), other);
    lock?.beat();
    lock?.release();
    expect(readFileSync(join(data, "update.lock"), "utf8")).toBe(other);
  });
});
