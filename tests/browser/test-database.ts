import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "@engine";
import { rateLimit, user, verification } from "@schema/auth";
import {
  auditEntry,
  installation,
  membership,
  organization,
} from "@schema/club";
import { eventCheckIn } from "@schema/registrations";
import { openTestDatabases, truncateCascade } from "../support/database";

/*
 * Migrator access for the browser journeys, on the build's engine: tests/config/playwright.config.ts
 * resolves `@engine` and `@schema` from db/mariadb/tsconfig.json when
 * DATABASE_ENGINE=mariadb. Only the disposable local rotapress_test database is
 * accepted (see tests/support/database.ts).
 */

export type BrowserDatabase = { database: Database; close(): Promise<void> };

export async function openBrowserDatabase(): Promise<BrowserDatabase> {
  const { migrator, close } = await openTestDatabases();
  return { database: migrator, close };
}

/** Clears the installed club and nominates `ownerEmail` with a fresh setup claim. */
export async function resetInstallation(
  database: Database,
  ownerEmail: string,
  claim: string,
) {
  await truncateCascade(database, [
    installation,
    organization,
    membership,
    auditEntry,
    rateLimit,
    verification,
    user,
  ]);
  await database.insert(installation).values({
    id: 1,
    nominatedEmail: ownerEmail,
    claimHash: createHash("sha256").update(claim).digest("hex"),
    claimExpiresAt: new Date(Date.now() + 10 * 60_000),
  });
}

/** Advances one limiter window, as a new editing session would. */
export async function expireRateLimit(database: Database, key: string) {
  await database
    .update(rateLimit)
    .set({ lastRequest: Date.now() - 61_000 })
    .where(eq(rateLimit.key, key));
}

/** The account id for a synthetic email address. */
export async function userIdFor(database: Database, email: string) {
  const [row] = await database
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  if (!row) throw new Error("The synthetic account does not exist.");
  return row.id;
}

/** The door code a booking's QR image carries, once its booker has opened it. */
export async function checkInCodeFor(
  database: Database,
  eventId: string,
  email: string,
) {
  const [row] = await database
    .select({
      code: eventCheckIn.code,
      registrationId: eventCheckIn.registrationId,
    })
    .from(eventCheckIn)
    .innerJoin(user, eq(user.id, eventCheckIn.registrationUserId))
    .where(and(eq(eventCheckIn.eventId, eventId), eq(user.email, email)));
  if (!row) throw new Error("The synthetic booking has no door code yet.");
  return row;
}
