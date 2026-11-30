import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import {
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { secret, sha256, writePrivate } from "./settings.mjs";

/*
 * Owner recovery for an installed club, with the installer account: revoke the
 * owner's sessions, API keys and AI connections and issue a 15-minute claim that the owner redeems at
 * /recovery after signing in again with their verified email. Like the local
 * recovery command, it never creates an owner or changes permissions.
 *
 * Two callers share the transaction: `recover-owner` in Terminal, and the
 * scheduled task for a recovery the owner started on /recovery
 * (owner_recovery_task.mjs), which keeps the session that confirmed it.
 */

export const recoveryClaimMinutes = 15;

/** A refusal the owner can act on; nothing was changed. */
export class RecoveryRefused extends Error {}

const ownerByEmail = `SELECT m.organization_id AS organizationId, m.user_id AS userId, LOWER(u.email) AS email
  FROM membership m JOIN \`user\` u ON u.id = m.user_id
  WHERE LOWER(u.email) = ? AND u.email_verified = TRUE AND m.status = 'approved' AND m.role = 'owner'`;
// The website names the user; the task checks again that it is the one verified,
// approved owner who holds the email the installer recorded.
const recordedOwner = `SELECT m.organization_id AS organizationId, m.user_id AS userId, LOWER(u.email) AS email
  FROM membership m JOIN \`user\` u ON u.id = m.user_id
  JOIN installation i ON i.id = 1 AND i.organization_id = m.organization_id AND i.completed_at IS NOT NULL
    AND LOWER(i.nominated_email) = LOWER(u.email)
  WHERE m.user_id = ? AND u.email_verified = TRUE AND m.status = 'approved' AND m.role = 'owner'`;

/**
 * One transaction: check the owner, end earlier unused claims, record the new
 * claim's hash, revoke the owner's sessions (except `keepSessionId`), API keys
 * and OAuth tokens, and audit.
 * @param {import("mysql2/promise").Connection} connection installer account
 * @param {{ email?: string, userId?: string, claimHash: string, keepSessionId?: string }} target
 * @returns {Promise<{ recoveryId: string }>}
 */
export async function issueOwnerRecovery(connection, { email, userId, claimHash, keepSessionId }) {
  await connection.beginTransaction();
  try {
    const [owners] = await connection.query(userId === undefined ? ownerByEmail : recordedOwner, [userId ?? email]);
    if (owners.length !== 1)
      throw new RecoveryRefused(userId === undefined
        ? "Recovery requires exactly one verified, approved existing owner; nothing was changed."
        : "Recovery from the website is only for the owner email entered in the installer, which must belong to one verified, approved owner. Nothing was changed.");
    const owner = owners[0];
    await connection.query("SELECT id FROM organization WHERE id = ? FOR UPDATE", [owner.organizationId]);
    const [current] = await connection.query(
      "SELECT 1 FROM membership WHERE organization_id = ? AND user_id = ? AND status = 'approved' AND role = 'owner'",
      [owner.organizationId, owner.userId],
    );
    if (current.length !== 1) throw new RecoveryRefused("Owner membership changed; recovery was not issued.");
    const recoveryId = randomUUID();
    await connection.query(
      "UPDATE owner_recovery SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND used_at IS NULL",
      [owner.userId],
    );
    try {
      await connection.query(
        `INSERT INTO owner_recovery (id, organization_id, user_id, nominated_email, claim_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ${recoveryClaimMinutes} MINUTE))`,
        [recoveryId, owner.organizationId, owner.userId, owner.email, claimHash],
      );
    } catch (error) {
      // The claim is unique: a request replayed after its claim was issued.
      if (error?.errno === 1062) throw new RecoveryRefused("This recovery link was already used. Ask for a new one.");
      throw error;
    }
    if (keepSessionId === undefined)
      await connection.query("DELETE FROM `session` WHERE user_id = ?", [owner.userId]);
    else
      await connection.query("DELETE FROM `session` WHERE user_id = ? AND id <> ?", [owner.userId, keepSessionId]);
    // Automation already re-checks the session each key or token came from, so
    // those of ended sessions stop working. Recovery also revokes them outright,
    // whichever session created them: the owner connects AI clients again.
    await connection.query("DELETE FROM apikey WHERE reference_id = ?", [owner.userId]);
    await connection.query(
      "UPDATE oauth_access_token SET revoked = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked IS NULL",
      [owner.userId],
    );
    await connection.query(
      `UPDATE oauth_refresh_token SET revoked = UTC_TIMESTAMP(3), rotation_replay_response = NULL,
         rotation_replay_expires_at = NULL WHERE user_id = ? AND revoked IS NULL`,
      [owner.userId],
    );
    await connection.query(
      `INSERT INTO audit_entry (id, organization_id, actor_user_id, action, target_id)
       VALUES (?, ?, ?, 'owner.recovery.requested', ?)`,
      [randomUUID(), owner.organizationId, owner.userId, recoveryId],
    );
    await connection.commit();
    return { recoveryId };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function withInstaller(migratorUrl, work) {
  const connection = await mysql.createConnection(mariaDbConnectionOptions(migratorUrl));
  try {
    await configureMariaDbSession(connection);
    return await work(connection);
  } finally {
    await connection.end().catch(() => undefined);
  }
}

/** `recover-owner <email>` in Terminal: every session ends; the claim goes to a private file. */
export async function recoverOwner({ files, migratorUrl, appUrl, email }) {
  const nominated = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(nominated) || nominated.length > 254)
    throw new Error("Use recover-owner with the existing owner's email address.");
  const claim = secret();
  await withInstaller(migratorUrl, (connection) => issueOwnerRecovery(connection, { email: nominated, claimHash: sha256(claim) }));
  writePrivate(files.recoveryClaim, `${claim}\n`);
  return { recoveryUrl: `${appUrl}/recovery`, claimFile: files.recoveryClaim, expiresInMinutes: recoveryClaimMinutes };
}

/** A recovery the owner confirmed on /recovery; the claim is the emailed link's secret. */
export const recoverRequestedOwner = (migratorUrl, request) =>
  withInstaller(migratorUrl, (connection) => issueOwnerRecovery(connection, {
    userId: request.userId,
    claimHash: request.claimHash,
    keepSessionId: request.keepSessionId,
  }));
