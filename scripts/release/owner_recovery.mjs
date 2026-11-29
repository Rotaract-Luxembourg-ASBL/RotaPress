import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import {
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { secret, sha256, writePrivate } from "./settings.mjs";

/*
 * Owner recovery for an installed club, run by someone with access to the hosting
 * account: revoke the owner's sessions and issue a 15-minute claim that the owner
 * redeems at /recovery after signing in again with their verified email. Like the
 * local recovery command, it never creates an owner or changes permissions.
 */
export async function recoverOwner({ files, migratorUrl, appUrl, email }) {
  const nominated = String(email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(nominated) || nominated.length > 254)
    throw new Error("Use recover-owner with the existing owner's email address.");
  const connection = await mysql.createConnection(mariaDbConnectionOptions(migratorUrl));
  try {
    await configureMariaDbSession(connection);
    await connection.beginTransaction();
    try {
      const [owners] = await connection.query(
        `SELECT m.organization_id AS organizationId, m.user_id AS userId
         FROM membership m JOIN \`user\` u ON u.id = m.user_id
         WHERE LOWER(u.email) = ? AND u.email_verified = TRUE AND m.status = 'approved' AND m.role = 'owner'`,
        [nominated],
      );
      if (owners.length !== 1)
        throw new Error("Recovery requires exactly one verified, approved existing owner; nothing was changed.");
      const owner = owners[0];
      await connection.query("SELECT id FROM organization WHERE id = ? FOR UPDATE", [owner.organizationId]);
      const [current] = await connection.query(
        "SELECT 1 FROM membership WHERE organization_id = ? AND user_id = ? AND status = 'approved' AND role = 'owner'",
        [owner.organizationId, owner.userId],
      );
      if (current.length !== 1) throw new Error("Owner membership changed; recovery was not issued.");
      const claim = secret();
      const recoveryId = randomUUID();
      await connection.query(
        "UPDATE owner_recovery SET used_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND used_at IS NULL",
        [owner.userId],
      );
      await connection.query(
        `INSERT INTO owner_recovery (id, organization_id, user_id, nominated_email, claim_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE))`,
        [recoveryId, owner.organizationId, owner.userId, nominated, sha256(claim)],
      );
      await connection.query("DELETE FROM `session` WHERE user_id = ?", [owner.userId]);
      await connection.query(
        `INSERT INTO audit_entry (id, organization_id, actor_user_id, action, target_id)
         VALUES (?, ?, ?, 'owner.recovery.requested', ?)`,
        [randomUUID(), owner.organizationId, owner.userId, recoveryId],
      );
      await connection.commit();
      writePrivate(files.recoveryClaim, `${claim}\n`);
      return { recoveryUrl: `${appUrl}/recovery`, claimFile: files.recoveryClaim, expiresInMinutes: 15 };
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  } finally {
    await connection.end();
  }
}
