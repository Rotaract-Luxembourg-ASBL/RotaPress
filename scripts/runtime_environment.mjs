import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { readEnv } from "./local_common.mjs";

/** PostgreSQL check for encrypted saved data in the local `club` schema. */
export const savedCredentialQuery = `SELECT
    EXISTS (SELECT 1 FROM club.luma_connection WHERE credential IS NOT NULL)
    OR EXISTS (SELECT 1 FROM club.luma_webhook WHERE secret IS NOT NULL)
    OR EXISTS (SELECT 1 FROM club.google_auth_configuration WHERE client_secret IS NOT NULL)
    OR EXISTS (SELECT 1 FROM club.form_webhook)
    OR EXISTS (SELECT 1 FROM club.email_connection)
    OR EXISTS (SELECT 1 FROM club.calendar_source)
    AS present`;

/** Never replace a lost key while any feature still has encrypted saved data.
 * @param {string} runtimePath
 * @param {() => Promise<boolean>} credentialsSaved whether encrypted saved data exists
 */
export async function ensureIntegrationKey(runtimePath, credentialsSaved) {
  const config = readEnv(runtimePath);
  if (config.INTEGRATION_ENCRYPTION_KEY) return;
  if (await credentialsSaved())
    throw new Error(
      "Restore the existing integration encryption key before setup; saved credentials were preserved.",
    );
  appendFileSync(runtimePath, `\nINTEGRATION_ENCRYPTION_KEY=${randomBytes(32).toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
}
