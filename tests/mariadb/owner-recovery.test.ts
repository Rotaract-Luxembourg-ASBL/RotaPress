import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connection } from "mysql2/promise";
import type { Pool } from "mysql2";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as authSchema from "../../db/mariadb/schema/auth";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { RecoveryService } from "../../src/core/installation/RecoveryService";
import {
  createMariaDbDatabase,
  type MariaDbDatabase,
  type MariaDbTransaction,
} from "../../src/infrastructure/database/mariadb/client";
import { recoverOwner } from "../../scripts/release/owner_recovery.mjs";
import { runOwnerRecoveryRequest } from "../../scripts/release/owner_recovery_task.mjs";
import { dataFiles, envText } from "../../scripts/release/settings.mjs";
import { mariaDbTargets, openSession, resetFoundation, rows } from "./harness";

/*
 * M10 on real MariaDB 11.4 with cPanel-shaped accounts: the scheduled task issues
 * the claim for an owner recovery confirmed on /recovery with the installer
 * account, keeps only the confirming session, revokes the owner's API keys and
 * OAuth tokens, refuses anyone but the recorded owner and a replayed request,
 * and the website account redeems the claim once.
 * `recover-owner` in Terminal shares the transaction and still ends every session.
 */

const identity = {
  name: "Fictional Community Club",
  tagline: "Synthetic MariaDB recovery club",
  description: "",
  locale: "en" as const,
  timezone: "Europe/Luxembourg",
  accentColor: "#25636b",
};
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
let migrator: Connection;
let migratorUrl: string;
let pool: Pool;
let db: MariaDbDatabase;
let installer: InstallationService<MariaDbTransaction>;
let work: string;
let files: ReturnType<typeof dataFiles>;

async function syntheticActor(label: string): Promise<TrustedActor> {
  const userId = randomUUID();
  const email = `${label}-${userId}@example.test`;
  await db.insert(authSchema.user).values({ id: userId, name: label, email, emailVerified: true });
  return { userId, email, emailVerified: true, sessionId: randomUUID(), authenticatedAt: new Date(), authMethod: "email-otp" };
}

async function installedClub() {
  const owner = await syntheticActor("owner");
  const claim = randomBytes(32).toString("base64url");
  // The runtime account cannot create installation state; the installer does.
  await migrator.query(
    "INSERT INTO installation (id, nominated_email, claim_hash, claim_expires_at) VALUES (1, ?, ?, ?)",
    [owner.email, sha256(claim), new Date(Date.now() + 60_000)],
  );
  await installer.complete(owner, { ...identity, claim });
  const [club] = await rows<{ id: string }>(migrator, "SELECT id FROM organization");
  return { owner, organizationId: club!.id };
}

async function signedIn(userId: string, id: string) {
  await migrator.query(
    "INSERT INTO `session` (id, user_id, token, expires_at, auth_method) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR), 'email-otp')",
    [id, userId, randomUUID()],
  );
}
const sessions = async () =>
  (await rows<{ id: string }>(migrator, "SELECT id FROM `session` ORDER BY id")).map((row) => row.id);
const claims = () =>
  rows<{ id: string; userId: string; nominatedEmail: string; claimHash: string; usedAt: Date | null; remaining: number }>(
    migrator,
    `SELECT id, user_id AS userId, nominated_email AS nominatedEmail, claim_hash AS claimHash, used_at AS usedAt,
       TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), expires_at) AS remaining FROM owner_recovery ORDER BY created_at`,
  );
/** Synthetic automation credentials: API keys and OAuth tokens of a test client. */
async function credentials(client: string, userId: string, sessionId: string) {
  await migrator.query(
    "INSERT INTO apikey (id, reference_id, `key`, created_at, updated_at, metadata) VALUES (?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), ?)",
    [randomUUID(), userId, randomUUID(), JSON.stringify({ sessionId })],
  );
  const refreshId = randomUUID();
  await migrator.query(
    `INSERT INTO oauth_refresh_token (id, token, client_id, session_id, user_id, expires_at, created_at, scopes, rotation_replay_response)
     VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 7 DAY), UTC_TIMESTAMP(3), '[]', 'synthetic-replay')`,
    [refreshId, randomUUID(), client, sessionId, userId],
  );
  await migrator.query(
    `INSERT INTO oauth_access_token (id, token, client_id, session_id, user_id, refresh_id, expires_at, created_at, scopes)
     VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 5 MINUTE), UTC_TIMESTAMP(3), '[]')`,
    [randomUUID(), randomUUID(), client, sessionId, userId, refreshId],
  );
}
const live = async (userId: string) => ({
  keys: (await rows(migrator, "SELECT id FROM apikey WHERE reference_id = ?", [userId])).length,
  access: (await rows(migrator, "SELECT id FROM oauth_access_token WHERE user_id = ? AND revoked IS NULL", [userId])).length,
  refresh: (await rows(migrator, "SELECT id FROM oauth_refresh_token WHERE user_id = ? AND revoked IS NULL", [userId])).length,
  replays: (await rows(migrator, "SELECT id FROM oauth_refresh_token WHERE user_id = ? AND rotation_replay_response IS NOT NULL", [userId])).length,
});

const request = (body: Record<string, unknown>) =>
  writeFileSync(files.recoveryRequest, JSON.stringify({
    format: 1, id: randomUUID(), keepSessionId: "keep-me", requestedAt: new Date().toISOString(), ...body,
  }));

beforeAll(async () => {
  const targets = await mariaDbTargets();
  migratorUrl = targets.migrator;
  migrator = await openSession(targets.migrator);
  ({ db, pool } = createMariaDbDatabase(targets.runtime, 5));
  installer = new InstallationService(new DatabaseInstallationStore(db));
});

beforeEach(async () => {
  await resetFoundation(migrator);
  work = mkdtempSync(join(tmpdir(), "rotapress-recovery-"));
  files = dataFiles(join(work, "rotapress-data"));
  mkdirSync(files.directory, { recursive: true });
  writeFileSync(files.migrator, envText({ MIGRATION_DATABASE_URL: migratorUrl }));
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

afterAll(async () => {
  await migrator?.end();
  await new Promise((done) => pool?.end(done));
});

describe("M10 owner recovery finished by the scheduled task on real MariaDB 11.4", () => {
  it("issues the link's claim for the recorded owner, signs out only the other sessions and audits; the website redeems it once", async () => {
    const { owner, organizationId } = await installedClub();
    const other = await syntheticActor("other");
    await signedIn(owner.userId, "keep-me");
    await signedIn(owner.userId, "stolen-laptop");
    await signedIn(other.userId, "other-member");
    const client = `recovery-client-${randomUUID()}`;
    await migrator.query("INSERT INTO oauth_client (id, client_id, redirect_uris) VALUES (?, ?, ?)",
      [randomUUID(), client, JSON.stringify(["https://client.rotapress-example.org/callback"])]);
    try {
      await credentials(client, owner.userId, "stolen-laptop");
      await credentials(client, owner.userId, "keep-me");
      await credentials(client, other.userId, "other-member");
      const secret = randomBytes(32).toString("base64url");
      const requestId = randomUUID();
      request({ id: requestId, userId: owner.userId, claimHash: sha256(secret) });

      expect(await runOwnerRecoveryRequest({ files })).toMatchObject({ outcome: "issued" });
      // Every API key and OAuth token of the owner is revoked; nobody else's.
      expect(await live(owner.userId)).toEqual({ keys: 0, access: 0, refresh: 0, replays: 0 });
      expect(await live(other.userId)).toEqual({ keys: 1, access: 1, refresh: 1, replays: 1 });
      expect(existsSync(files.recoveryRequest)).toBe(false);
      expect(await sessions()).toEqual(["keep-me", "other-member"]);
      const [claim, ...more] = await claims();
      expect(more).toEqual([]);
      expect(claim).toMatchObject({ userId: owner.userId, nominatedEmail: owner.email, claimHash: sha256(secret), usedAt: null });
      expect(Number(claim!.remaining)).toBeGreaterThan(14 * 60);
      expect(Number(claim!.remaining)).toBeLessThanOrEqual(15 * 60);
      expect(await rows(migrator, "SELECT organization_id AS organizationId, actor_user_id AS actorUserId, target_id AS targetId FROM audit_entry WHERE action = 'owner.recovery.requested'"))
        .toEqual([{ organizationId, actorUserId: owner.userId, targetId: claim!.id }]);
      const recorded = readFileSync(files.recoveryStatus, "utf8");
      expect(JSON.parse(recorded)).toMatchObject({ format: 1, lastResult: { requestId, userId: owner.userId, sessionId: "keep-me",
        outcome: "issued", recoveryId: claim!.id } });
      expect(recorded).not.toContain(owner.email);
      expect(recorded).not.toContain(sha256(secret));

      // The website account redeems it with the link's secret, once.
      const confirming = { ...owner, sessionId: "keep-me" };
      await new RecoveryService(db).complete(confirming, { claim: secret });
      await expect(new RecoveryService(db).complete(confirming, { claim: secret })).rejects.toMatchObject({
        code: "RECOVERY_CLAIM_INVALID",
      });
      expect((await claims())[0]!.usedAt).toBeInstanceOf(Date);

      // A replayed request is refused and changes nothing.
      await signedIn(owner.userId, "new-phone");
      request({ userId: owner.userId, claimHash: sha256(secret) });
      expect(await runOwnerRecoveryRequest({ files })).toEqual({
        outcome: "refused", message: "This recovery link was already used. Ask for a new one." });
      expect(await sessions()).toEqual(["keep-me", "new-phone", "other-member"]);
      expect(await claims()).toHaveLength(1);
    } finally {
      await migrator.query("DELETE FROM oauth_client WHERE client_id = ?", [client]);
      await migrator.query("DELETE FROM apikey WHERE reference_id IN (?, ?)", [owner.userId, other.userId]);
    }
  });

  it("refuses anyone but the one verified, approved owner with the recorded email, changing nothing", async () => {
    const { owner, organizationId } = await installedClub();
    const second = await syntheticActor("second-owner");
    await migrator.query(
      "INSERT INTO membership (id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'owner', 'approved')",
      [randomUUID(), organizationId, second.userId],
    );
    await signedIn(second.userId, "second-session");
    await signedIn(owner.userId, "owner-session");
    const refusal = { outcome: "refused", message: expect.stringContaining("only for the owner email entered in the installer") };
    request({ userId: second.userId, claimHash: sha256("second"), keepSessionId: "none" });
    expect(await runOwnerRecoveryRequest({ files })).toEqual(refusal);
    await migrator.query("UPDATE `user` SET email_verified = FALSE WHERE id = ?", [owner.userId]);
    request({ userId: owner.userId, claimHash: sha256("unverified"), keepSessionId: "none" });
    expect(await runOwnerRecoveryRequest({ files })).toEqual(refusal);
    await migrator.query("UPDATE `user` SET email_verified = TRUE WHERE id = ?", [owner.userId]);
    await migrator.query("UPDATE membership SET status = 'suspended' WHERE user_id = ?", [owner.userId]);
    request({ userId: owner.userId, claimHash: sha256("suspended"), keepSessionId: "none" });
    expect(await runOwnerRecoveryRequest({ files })).toEqual(refusal);
    expect(await sessions()).toEqual(["owner-session", "second-session"]);
    expect(await claims()).toEqual([]);
    expect(await rows(migrator, "SELECT id FROM audit_entry WHERE action = 'owner.recovery.requested'")).toEqual([]);
  });

  it("keeps recover-owner in Terminal: every session and API key ends and the claim goes to the private file", async () => {
    const { owner } = await installedClub();
    await signedIn(owner.userId, "owner-a");
    await signedIn(owner.userId, "owner-b");
    await migrator.query(
      "INSERT INTO apikey (id, reference_id, `key`, created_at, updated_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))",
      [randomUUID(), owner.userId, randomUUID()],
    );
    const result = await recoverOwner({ files, migratorUrl, appUrl: "https://club.rotapress-example.org", email: ` ${owner.email.toUpperCase()}` });
    expect(result).toEqual({ recoveryUrl: "https://club.rotapress-example.org/recovery", claimFile: files.recoveryClaim, expiresInMinutes: 15 });
    expect(await sessions()).toEqual([]);
    expect(await rows(migrator, "SELECT id FROM apikey WHERE reference_id = ?", [owner.userId])).toEqual([]);
    const claim = readFileSync(files.recoveryClaim, "utf8").trim();
    expect(claim).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(await claims()).toMatchObject([{ userId: owner.userId, nominatedEmail: owner.email, claimHash: sha256(claim) }]);
    await expect(recoverOwner({ files, migratorUrl, appUrl: "https://club.rotapress-example.org", email: "nobody@example.test" }))
      .rejects.toThrow("Recovery requires exactly one verified, approved existing owner; nothing was changed.");
  });
});
