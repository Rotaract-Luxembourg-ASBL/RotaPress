import "server-only";
import { and, eq } from "drizzle-orm";
import { jsonFromText, jsonText, jsonTypeIs } from "@engine";
import { verification } from "@schema/auth";
import type { Transaction } from "@/core/authorization/AuthorizationService";

/** Find only provider authorization-code IDs for this exact registered client.
 * Non-JSON OTP/provider state reads as NULL, so values never reach memory or fail.
 * Call under the grant lock, then delete these IDs in the provider transaction. */
export async function oauthAuthorizationCodeIds(
  tx: Transaction,
  clientId: string,
) {
  const state = jsonFromText(verification.value);
  const rows = await tx
    .select({ id: verification.id })
    .from(verification)
    .where(
      and(
        jsonTypeIs(state, "object"),
        eq(jsonText(state, "type"), "authorization_code"),
        eq(jsonText(state, "query", "client_id"), clientId),
      ),
    );
  return rows.map((row) => row.id);
}
