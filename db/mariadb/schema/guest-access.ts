import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  int,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { user } from "./auth";
import { clubEvent } from "./events";
import { lumaGuestProjection } from "./luma-sync";
import { eventRegistration } from "./registrations";
import {
  identifier,
  instant,
  recordedAt,
  uuid,
  uuidKey,
} from "./columns";

// Mirrors db/schema/guest-access.ts; active grants use generated unique keys.
export const guestAccess = mysqlTable(
  "guest_access",
  {
    id: uuidKey(),
    organizationId: uuid("organization_id").notNull(),
    eventId: uuid("event_id").notNull(),
    registrationId: uuid("registration_id"),
    registrationUserId: identifier("registration_user_id"),
    lumaGuestId: uuid("luma_guest_id"),
    recipientEmail: varchar("recipient_email", { length: 254 }).notNull(),
    claimedBy: identifier("claimed_by").references(() => user.id),
    claimedAt: instant("claimed_at"),
    revokedAt: instant("revoked_at"),
    createdBy: identifier("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: recordedAt("created_at"),
    version: int("version").notNull().default(1),
    activeRegistrationId: uuid("active_registration_id").generatedAlwaysAs(
      sql`case when \`revoked_at\` is null then \`registration_id\` end`,
      { mode: "stored" },
    ),
    activeLumaGuestId: uuid("active_luma_guest_id").generatedAlwaysAs(
      sql`case when \`revoked_at\` is null then \`luma_guest_id\` end`,
      { mode: "stored" },
    ),
  },
  (t) => [
    foreignKey({
      name: "guest_access_event_scope",
      columns: [t.eventId, t.organizationId],
      foreignColumns: [clubEvent.id, clubEvent.organizationId],
    }),
    foreignKey({
      name: "guest_access_registration_scope",
      columns: [
        t.registrationId,
        t.eventId,
        t.organizationId,
        t.registrationUserId,
      ],
      foreignColumns: [
        eventRegistration.id,
        eventRegistration.eventId,
        eventRegistration.organizationId,
        eventRegistration.userId,
      ],
    }),
    foreignKey({
      name: "guest_access_provider_scope",
      columns: [t.lumaGuestId, t.eventId, t.organizationId],
      foreignColumns: [
        lumaGuestProjection.id,
        lumaGuestProjection.eventId,
        lumaGuestProjection.organizationId,
      ],
    }),
    check(
      "guest_access_source",
      sql`${t.registrationId} is not null and ${t.registrationUserId} is not null and ${t.lumaGuestId} is null or ${t.registrationId} is null and ${t.registrationUserId} is null and ${t.lumaGuestId} is not null`,
    ),
    check(
      "guest_access_claim",
      sql`${t.claimedBy} is null = (${t.claimedAt} is null)`,
    ),
    check(
      "guest_access_native_identity",
      sql`${t.registrationUserId} is null or ${t.claimedBy} is null or ${t.registrationUserId} = ${t.claimedBy}`,
    ),
    check(
      "guest_access_email",
      sql`${t.recipientEmail} = lcase(trim(${t.recipientEmail})) and char_length(${t.recipientEmail}) between 3 and 254`,
    ),
    check("guest_access_version", sql`${t.version} > 0`),
    uniqueIndex("guest_access_native_active").on(t.activeRegistrationId),
    uniqueIndex("guest_access_provider_active").on(t.activeLumaGuestId),
    index("guest_access_event_history").on(t.eventId, t.createdAt),
    index("guest_access_recipient").on(t.organizationId, t.recipientEmail),
    index("guest_access_claimed_by").on(t.claimedBy),
    index("guest_access_created_by").on(t.createdBy),
    index("guest_access_native_history").on(t.registrationId),
    index("guest_access_provider_history").on(t.lumaGuestId),
  ],
);
