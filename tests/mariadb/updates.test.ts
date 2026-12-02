import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pointTo, readCurrent } from "../../scripts/release/layout.mjs";
import { dataFiles, ensurePrivateDirectory, envText } from "../../scripts/release/settings.mjs";
import { updateFeed } from "../../scripts/release/update_feed.mjs";
import { staleWebsiteProcesses, waitForWebsite } from "../../scripts/release/update_steps.mjs";
import {
  compareVersions,
  decideUpdate,
  readTrustedKeys,
  satisfiesNode,
  signManifest,
  UpdateRefused,
  verifyManifest,
} from "../../scripts/release/update_manifest.mjs";
import { acquireUpdateLock, readStatus } from "../../scripts/release/update_state.mjs";
import { runUpdater } from "../../scripts/release/updater.mjs";
import { publishRelease, startReleaseFeed } from "../release/release-feed.mjs";

/* M08: automatic updates — signatures, refusals, installation and rollback, with a local release feed. */

type Ledger = { tag: string; state: string }[];
let privateKey: KeyObject;
let publicEntry: { id: string; publicKey: string };
let work: string;
let root: string;
let files: ReturnType<typeof dataFiles>;
let feedFolder: string;
let feed: Awaited<ReturnType<typeof startReleaseFeed>>;
let current: { name: string; folder: string };

beforeAll(() => {
  const pair = generateKeyPairSync("ed25519");
  privateKey = pair.privateKey;
  publicEntry = { id: "rotapress-test-1", publicKey: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
});

/** A synthetic release folder: RELEASE.json and the keys it trusts. */
function release(parent: string, version: string, migrations = ["0000_base"]) {
  const commit = randomBytes(20).toString("hex");
  const name = `rotapress-${version}-${commit.slice(0, 12)}-mariadb`;
  const folder = join(parent, name);
  mkdirSync(join(folder, "app", "scripts", "release"), { recursive: true });
  writeFileSync(join(folder, "RELEASE.json"), JSON.stringify({
    name, version, commit, engine: "mariadb", node: ">=24.21.0 <25", startupFile: "server.js",
    builtAt: new Date().toISOString(), migrations, updates: { repository: "example/rotapress" },
  }));
  writeFileSync(join(folder, "app", "scripts", "release", "update-keys.json"), JSON.stringify({ keys: [publicEntry] }));
  return { name, folder, commit };
}

function publish(version: string, migrations = ["0000_base"]) {
  const staging = mkdtempSync(join(work, "build-"));
  const built = release(staging, version, migrations);
  return { ...publishRelease({ release: built.folder, feed: feedFolder, privateKey }), commit: built.commit };
}

const keys = () => readTrustedKeys(join(current.folder, "app", "scripts", "release", "update-keys.json"));
const ledger: Ledger = [{ tag: "0000_base", state: "applied" }];

/** Stand-in for the new release's deploy.mjs: moves it into place and switches. */
function activation(applied: string[] = []) {
  return vi.fn(async ({ staged, root: folder }: { staged: string; root: string }) => {
    const name = staged.split(/[\\/]/u).at(-1)!;
    rmSync(join(folder, "releases", name), { recursive: true, force: true });
    renameSync(staged, join(folder, "releases", name));
    pointTo(folder, name);
    return { activated: name, applied, backup: join(files.backups, "rotapress-20261129T120000Z") };
  });
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    env: { ROTAPRESS_UPDATE_FEED: feed.url },
    keys: keys(),
    nodeVersion: "v24.22.3",
    sleep: async () => undefined,
    freeBytes: () => null,
    appliedTags: async () => ledger,
    ownerEmails: async () => ["owner@club.example.org"],
    // The account in use, as read from the database (email-import.test.ts reads a real one).
    senderInUse: async () => ({ provider: "smtp", senderName: "Synthetic Club", senderEmail: "club@example.org", replyTo: "",
      smtp: { host: "smtp.example.org", port: 587, username: "club" }, secret: "synthetic" }),
    send: vi.fn(async () => ({ ok: true, message: "sent" })),
    waitForWebsite: vi.fn(async () => true),
    // Never look for or signal a real process from a test.
    endProcess: vi.fn(() => false),
    staleProcesses: vi.fn(() => []),
    activate: activation(),
    ...overrides,
  };
}
const run = (overrides?: Record<string, unknown>, request?: { action: "update" | "check" }) =>
  runUpdater({ files, releaseRoot: current.folder, request, deps: deps(overrides) });

beforeEach(async () => {
  work = mkdtempSync(join(tmpdir(), "rotapress-updates-"));
  root = join(work, "rotapress");
  mkdirSync(join(root, "releases"), { recursive: true });
  current = release(join(root, "releases"), "0.2.0");
  pointTo(root, current.name);
  files = dataFiles(join(work, "data"));
  ensurePrivateDirectory(files.directory);
  writeFileSync(files.runtime, envText({
    DATABASE_URL: "mariadb://cpuser_rotapressapp:synthetic@127.0.0.1:3306/cpuser_rotapress",
    APP_URL: "https://club.example.org", INTEGRATION_ENCRYPTION_KEY: "c".repeat(64), EMAIL_REMOTE_DELIVERY_ENABLED: "true",
  }));
  writeFileSync(files.migrator, envText({ MIGRATION_DATABASE_URL: "mariadb://cpuser_rotapressmigrator:synthetic@127.0.0.1:3306/cpuser_rotapress" }));
  feedFolder = join(work, "feed");
  mkdirSync(feedFolder);
  feed = await startReleaseFeed(feedFolder);
});
afterEach(async () => {
  await feed.close();
  rmSync(work, { recursive: true, force: true });
});

describe("M08 signed release manifests", () => {
  const manifest = (version = "0.3.0", extra: Record<string, unknown> = {}) => {
    const commit = "a".repeat(40);
    const name = `rotapress-${version}-${commit.slice(0, 12)}-mariadb`;
    return { format: "rotapress-update/1", channel: "stable", engine: "mariadb", name, version, commit, tag: `v${version}`,
      archive: `${name}.tar.gz`, size: 10, unpackedSize: 20, sha256: "b".repeat(64), node: ">=24.21.0 <25",
      migrations: ["0000_base", "0001_next"], publishedAt: "2026-11-29T12:00:00.000Z", ...extra };
  };

  it("accepts only a valid signature from a trusted key", () => {
    const trusted = keys();
    const signed = signManifest(manifest(), privateKey, "rotapress-test-1");
    expect(verifyManifest(signed, trusted).version).toBe("0.3.0");
    const envelope = JSON.parse(signed);
    const tampered = JSON.stringify({ ...envelope, manifest: envelope.manifest.replace("0001_next", "0001_evil") });
    expect(() => verifyManifest(tampered, trusted)).toThrow(/signature is not valid/u);
    expect(() => verifyManifest(JSON.stringify({ ...envelope, keyId: "rotapress-other-1" }), trusted)).toThrow(/does not trust/u);
    const stranger = signManifest(manifest(), generateKeyPairSync("ed25519").privateKey, "rotapress-test-1");
    expect(() => verifyManifest(stranger, trusted)).toThrow(UpdateRefused);
    expect(() => signManifest(manifest("0.3.0", { engine: "postgresql" }), privateKey, "rotapress-test-1")).toThrow(/not a MariaDB/u);
  });

  it("refuses downgrades, other builds, pre-releases, Node mismatches and changed history", () => {
    const installed = { engine: "mariadb", version: "0.3.0", commit: "a".repeat(40), migrations: ["0000_base"] };
    expect(decideUpdate(installed, manifest("0.2.9"), "v24.22.3")).toMatchObject({ install: false });
    expect(decideUpdate(installed, manifest("0.3.0"), "v24.22.3")).toMatchObject({ install: false });
    expect(() => decideUpdate({ ...installed, commit: "c".repeat(40) }, manifest("0.3.0"), "v24.22.3")).toThrow(/differs/u);
    expect(() => decideUpdate(installed, manifest("0.4.0-beta.1"), "v24.22.3")).toThrow(/test release/u);
    expect(() => decideUpdate(installed, manifest("0.4.0"), "v22.1.0")).toThrow(/needs Node.js/u);
    expect(() => decideUpdate({ ...installed, migrations: ["0000_other"] }, manifest("0.4.0"), "v24.22.3")).toThrow(/history/u);
    expect(decideUpdate(installed, manifest("0.4.0"), "v24.22.3")).toMatchObject({ install: true });
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
    expect(satisfiesNode(">=24.21.0 <25", "v24.21.0")).toBe(true);
    expect(satisfiesNode(">=24.21.0 <25", "v25.0.0")).toBe(false);
  });

  it("follows only GitHub release hosts, and a loopback feed only when configured", () => {
    const github = updateFeed({ updates: { repository: "example/rotapress" } });
    expect(github?.manifestUrl).toBe("https://github.com/example/rotapress/releases/latest/download/rotapress-mariadb-update.json");
    expect(github?.allows(new URL("https://release-assets.githubusercontent.com/x"))).toBe(true);
    expect(github?.allows(new URL("https://example.org/x"))).toBe(false);
    expect(github?.allows(new URL("http://github.com/x"))).toBe(false);
    expect(updateFeed({ updates: {} })).toBeNull();
    expect(() => updateFeed({}, "https://feed.example.org/")).toThrow(/loopback/u);
  });
});

describe("M08 automatic updates", () => {
  it("installs a newer signed release, checks it and emails the owner", async () => {
    const next = publish("0.3.0", ["0000_base", "0001_next"]);
    const options = deps();
    const result = await runUpdater({ files, releaseRoot: current.folder, deps: options });
    expect(result.outcome).toBe("updated");
    expect(readCurrent(root)).toBe(next.name);
    expect(existsSync(join(root, "releases", next.name, "RELEASE.json"))).toBe(true);
    expect(options.activate).toHaveBeenCalledOnce();
    expect(readdirSync(join(root, "incoming"))).toEqual([]);
    expect(readFileSync(join(root, "releases", next.name, "RELEASE.json"), "utf8")).toContain(next.commit);
    const status = readStatus(files);
    expect(status.lastResult).toMatchObject({ kind: "updated", from: "0.2.0", to: "0.3.0", notified: "sent" });
    expect(status.available).toBeNull();
    // Settings → Updates then reads "up to date", not "could not check".
    expect(status.lastCheck).toMatchObject({ outcome: "current", message: expect.stringMatching(/0\.3\.0 is installed/u) });
    expect(options.send).toHaveBeenCalledWith(expect.objectContaining({ ownerEmail: "owner@club.example.org" }),
      expect.objectContaining({ subject: "Synthetic Club: Your website now runs RotaPress 0.3.0" }));
    // Only the email service's settings reach the mailer: no database or website secrets.
    expect(JSON.stringify(options.send.mock.calls)).not.toContain("synthetic@");
    expect(JSON.stringify(options.send.mock.calls)).toContain("smtp.example.org");
  });

  it("records in the update's status that the owner was not emailed when the database cannot be read", async () => {
    publish("0.3.0", ["0000_base", "0001_next"]);
    const options = deps({ senderInUse: async () => { throw new Error("database unreachable"); } });
    expect((await runUpdater({ files, releaseRoot: current.folder, deps: options })).outcome).toBe("updated");
    expect(readStatus(files).lastResult).toMatchObject({ kind: "updated", notified: "failed",
      notifyNote: expect.stringContaining("could not read the email account from the database") });
    expect(options.send).not.toHaveBeenCalled();
  });

  it("refuses an older release without downloading it", async () => {
    publish("0.1.9");
    expect((await run()).outcome).toBe("current");
    expect(feed.requests.filter((path) => path.endsWith(".tar.gz"))).toEqual([]);
    expect(readStatus(files).lastCheck.message).toMatch(/never installs an older version/u);
    expect(readCurrent(root)).toBe(current.name);
  });

  it("refuses an archive that does not match its signed checksum", async () => {
    const next = publish("0.3.0");
    const bytes = readFileSync(next.archive);
    bytes[bytes.length - 5] ^= 0xff;
    writeFileSync(next.archive, bytes);
    const options = deps();
    const result = await runUpdater({ files, releaseRoot: current.folder, deps: options });
    expect(result).toMatchObject({ outcome: "failed", message: expect.stringMatching(/signed checksum/u) });
    expect(options.activate).not.toHaveBeenCalled();
    expect(readCurrent(root)).toBe(current.name);
    expect(readStatus(files).hold).toMatchObject({ version: "0.3.0" });
    expect(existsSync(join(root, "incoming", `${next.name}.tar.gz`))).toBe(false);
    // Held for a day: the next scheduled check does not download it again.
    rmSync(files.updateStatus);
    writeFileSync(files.updateStatus, JSON.stringify({ format: 1, hold: { version: "0.3.0", until: new Date(Date.now() + 60_000).toISOString() } }));
    expect((await run()).outcome).toBe("available");
  });

  it("returns to the previous release when the new one does not answer and no migration ran", async () => {
    const next = publish("0.3.0");
    const waitForWebsite = vi.fn(async ({ name }: { name?: string }) => name !== next.name);
    const result = await run({ waitForWebsite });
    expect(result.outcome).toBe("rolled-back");
    expect(readCurrent(root)).toBe(current.name);
    expect(readFileSync(join(root, "tmp", "restart.txt"), "utf8")).toMatch(/^\d{4}-/u);
    const status = readStatus(files);
    expect(status.hold).toEqual({ version: "0.3.0", until: null });
    expect(status.lastResult.message).toMatch(/went back to 0.2.0/u);
    // Not installed again automatically, but Update now tries it.
    expect((await run({ waitForWebsite }, { action: "check" })).outcome).toBe("available");
    expect((await run({ waitForWebsite }, { action: "update" })).outcome).toBe("rolled-back");
  });

  it("never switches back after migrations ran, and reports when the website answers again", async () => {
    const next = publish("0.3.0", ["0000_base", "0001_next"]);
    const result = await run({ activate: activation(["0001_next"]), waitForWebsite: vi.fn(async ({ name }: { name?: string }) => !name) });
    expect(result.outcome).toBe("unhealthy");
    expect(readCurrent(root)).toBe(next.name);
    expect(readStatus(files).watch).toEqual({ release: next.name });
    const moved = { name: next.name, folder: join(root, "releases", next.name) };
    const recovered = await runUpdater({ files, releaseRoot: moved.folder, deps: deps({
      appliedTags: async () => [...ledger, { tag: "0001_next", state: "applied" }], waitForWebsite: vi.fn(async () => true) }) });
    expect(readStatus(files).lastResult).toMatchObject({ kind: "recovered", to: "0.3.0" });
    expect(recovered.outcome).not.toBe("unhealthy");
  });

  it("keeps the running release and retries when activation stopped after changing the database", async () => {
    publish("0.3.0", ["0000_base", "0001_next"]);
    let calls = 0;
    // Read for the position, before activation, then after it stopped.
    const appliedTags = async () => (calls++ < 2 ? ledger : [...ledger, { tag: "0001_next", state: "in_progress" }]);
    const result = await run({ appliedTags, activate: vi.fn(async () => { throw new Error("Schema check failed."); }) });
    expect(result.outcome).toBe("stopped");
    expect(readCurrent(root)).toBe(current.name);
    expect(Date.parse(readStatus(files).retryAt)).toBeGreaterThan(Date.now());
  });

  it("only reports an available update while automatic updates are off, until the owner asks", async () => {
    publish("0.3.0");
    writeFileSync(files.updateSettings, JSON.stringify({ automatic: false }));
    const options = deps();
    expect((await runUpdater({ files, releaseRoot: current.folder, deps: options })).outcome).toBe("available");
    expect(readStatus(files).available).toMatchObject({ version: "0.3.0" });
    expect(options.activate).not.toHaveBeenCalled();
    expect((await run()).outcome).toBe("idle");
    writeFileSync(files.updateRequest, JSON.stringify({ id: crypto.randomUUID(), action: "update", requestedAt: new Date().toISOString() }));
    expect((await run()).outcome).toBe("updated");
    expect(existsSync(files.updateRequest)).toBe(false);
  });

  it("ends an idle run, once a minute, without the database or a process scan", async () => {
    writeFileSync(files.updateStatus, JSON.stringify({ format: 1,
      lastCheck: { at: new Date(Date.now() - 10 * 60_000).toISOString(), outcome: "current", message: "Up to date." } }));
    writeFileSync(files.releaseStarted, JSON.stringify({ pid: 4242, release: current.name }));
    const appliedTags = vi.fn(async () => ledger);
    const staleProcesses = vi.fn(() => []);
    // The first run reads the database once and records its position for this release.
    expect((await run({ appliedTags, staleProcesses })).outcome).toBe("idle");
    expect(appliedTags).toHaveBeenCalledOnce();
    expect(readStatus(files)).toMatchObject({ database: { release: current.name, position: "current" }, node: "v24.22.3" });
    appliedTags.mockClear();
    staleProcesses.mockClear();
    expect((await run({ appliedTags, staleProcesses })).outcome).toBe("idle");
    expect(appliedTags).not.toHaveBeenCalled();
    expect(staleProcesses).not.toHaveBeenCalled();
    // A website started on another release (a manual upload, a rollback) makes the run a full one.
    writeFileSync(files.releaseStarted, JSON.stringify({ pid: 4242, release: "rotapress-0.1.0-aaaaaaaaaaaa-mariadb" }));
    await run({ appliedTags, staleProcesses });
    expect(appliedTags).toHaveBeenCalledOnce();
    expect(staleProcesses).toHaveBeenCalledOnce();
  });

  it("checks hourly, and installs at once what the website's check found while automatic updates are on", async () => {
    const hourAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const recent = { format: 1, lastCheck: { at: hourAgo(50), outcome: "current", message: "RotaPress 0.2.0 is the latest version." } };
    writeFileSync(files.updateStatus, JSON.stringify(recent));
    publish("0.3.0");
    expect((await run()).outcome).toBe("idle");
    writeFileSync(files.updateStatus, JSON.stringify({ ...recent, lastCheck: { ...recent.lastCheck, at: hourAgo(61) } }));
    writeFileSync(files.updateSettings, JSON.stringify({ automatic: false }));
    expect((await run()).outcome).toBe("available");
    // The website's Check for updates wrote what it found a minute ago.
    const found = { format: 1, available: { version: "0.3.0" },
      lastCheck: { at: hourAgo(1), outcome: "available", message: "RotaPress 0.3.0 is available.", source: "website" } };
    writeFileSync(files.updateStatus, JSON.stringify(found));
    expect((await run()).outcome).toBe("idle"); // Automatic updates are off: Update now installs it.
    writeFileSync(files.updateSettings, JSON.stringify({ automatic: true }));
    expect((await run()).outcome).toBe("updated");
    expect(readStatus(files).lastCheck).not.toHaveProperty("source");
  });

  it("finishes the running release's database update, and lets one run at a time", async () => {
    const finishDatabase = vi.fn(async () => ({ backup: undefined, applied: ["0001_next"] }));
    const behind = async () => [{ tag: "0000_base", state: "applied" }];
    const ahead = release(join(root, "releases"), "0.2.1", ["0000_base", "0001_next"]);
    pointTo(root, ahead.name);
    const result = await runUpdater({ files, releaseRoot: ahead.folder, deps: deps({ appliedTags: behind, finishDatabase }) });
    expect(result.outcome).toBe("database-updated");
    expect(finishDatabase).toHaveBeenCalledOnce();
    const held = acquireUpdateLock(files);
    expect(held).not.toBeNull();
    // Email settings still in rotapress.env move only under the lock: a busy run
    // (the previous release still waiting for its update's health check) leaves
    // the file, which that run needs to email the owners.
    const moveEmailSettings = vi.fn(async () => null);
    expect((await run({ moveEmailSettings })).outcome).toBe("busy");
    expect(moveEmailSettings).not.toHaveBeenCalled();
    held?.release();
    await run({ moveEmailSettings });
    expect(moveEmailSettings).toHaveBeenCalledOnce();
  });

  it("refuses to update without a trusted key or the application folder, then checks at once when both are there", async () => {
    const next = publish("0.3.0");
    expect(await run({ keys: new Map() })).toMatchObject({ outcome: "refused", message: expect.stringMatching(/signing key/u) });
    const single = release(work, "0.2.0");
    const result = await runUpdater({ files, releaseRoot: single.folder, deps: deps() });
    expect(result).toMatchObject({ outcome: "refused", message: expect.stringMatching(/application folder/u) });
    expect(feed.requests).toEqual([]);
    // Those refusals never asked the feed, so they do not postpone the first check by an hour.
    expect((await run()).outcome).toBe("updated");
    expect(readCurrent(root)).toBe(next.name);
  });
});

describe("M08 restarts where the web server ignores tmp/restart.txt (LiteSpeed)", () => {
  const started = (release: string, pid: number, at = new Date().toISOString()) =>
    writeFileSync(files.releaseStarted, JSON.stringify({ release, pid, startedAt: at }));

  it("ends the previous website process once when it still serves after the grace period", async () => {
    started(current.name, 111, "2026-11-30T00:00:00.000Z");
    let clock = Date.parse("2026-11-30T00:10:00.000Z");
    const endProcess = vi.fn((pid: number) => {
      started("rotapress-0.3.0-aaaaaaaaaaaa-mariadb", 222, new Date(clock).toISOString());
      return pid === 111;
    });
    const healthyFetch = (async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 })) as typeof fetch;
    const works = await waitForWebsite({ files, origin: "http://127.0.0.1:1", name: "rotapress-0.3.0-aaaaaaaaaaaa-mariadb",
      since: new Date(clock).toISOString(), fetchFn: healthyFetch, replacePid: 111, endProcess, timeoutMs: 120_000,
      sleep: async (ms: number) => { clock += ms; }, now: () => clock });
    expect(works).toBe(true);
    expect(endProcess).toHaveBeenCalledExactlyOnceWith(111);
    expect(clock - Date.parse("2026-11-30T00:10:00.000Z")).toBeGreaterThanOrEqual(20_000);
  });

  it("hands the running process to the restart wait of an update", async () => {
    started(current.name, 333);
    publish("0.3.0");
    const waitForWebsite = vi.fn<(options: { name?: string; replacePid?: number }) => Promise<boolean>>(async () => true);
    expect((await run({ waitForWebsite })).outcome).toBe("updated");
    expect(waitForWebsite.mock.calls.find(([options]) => options.name)?.[0].replacePid).toBe(333);
  });

  it("ends website processes of another release on each scheduled run", async () => {
    const staleProcesses = vi.fn(() => [444]);
    const endProcess = vi.fn(() => true);
    await run({ staleProcesses, endProcess, keys: new Map() });
    expect(staleProcesses).toHaveBeenCalledWith(root, current.name);
    expect(endProcess).toHaveBeenCalledExactlyOnceWith(444);
    expect(readStatus(files).restartedAt).toBeTruthy();
  });

  it.skipIf(process.platform === "win32")("finds stale processes by their working folder", () => {
    const proc = join(work, "proc");
    const fake = (pid: number, cwd: string, command: string) => {
      mkdirSync(join(proc, String(pid)), { recursive: true });
      symlinkSync(cwd, join(proc, String(pid), "cwd"));
      writeFileSync(join(proc, String(pid), "cmdline"), command.split(" ").join(String.fromCharCode(0)));
    };
    fake(10, join(root, "rotapress-0.1.0-3409051e41cc-mariadb", "app"), "next-server (v16.3.8)");
    fake(11, join(root, "releases", current.name, "app"), "next-server (v16.3.8)");
    fake(12, join(root, "releases", "rotapress-0.1.9-cccccccccccc-mariadb", "app"), "next-server (v16.3.8)");
    fake(13, join(work, "elsewhere"), "next-server (v16.3.8)");
    fake(14, join(root, "releases", "rotapress-0.1.9-cccccccccccc-mariadb"), "node rotapress.mjs update --scheduled");
    fake(15, root, "node server.js");
    expect(staleWebsiteProcesses(root, current.name, proc).sort()).toEqual([10, 12]);
  });
});
