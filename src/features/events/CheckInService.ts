import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, max, sql, type SQL } from "drizzle-orm";
import { alias, ilike, sqlNow, textOrder } from "@engine";
import { z } from "zod";
import { installation } from "@schema/club";
import { user } from "@schema/auth";
import { eventCheckIn, eventRegistration } from "@schema/registrations";
import { AuditRepository } from "../../core/audit/AuditRepository";
import {
  AuthorizationService,
  DomainError,
  requireVerifiedActor,
  type DatabaseExecutor,
  type Transaction,
  type TrustedActor,
} from "../../core/authorization/AuthorizationService";
import { searchPattern } from "../../core/collections";
import type { Database } from "../../infrastructure/database/client";
import type { EventService } from "./EventService";
import {
  checkInCodeSchema,
  checkInListLimit,
  checkInListSchema,
  checkInMarkSchema,
  type CheckInAttendee,
  type CheckInCounts,
  type CheckInList,
  type CheckInMarked,
  type CheckInUnchanged,
} from "./check_in_schemas";

const arriver = alias(user, "check_in_arriver");
const displayName = (person: typeof user) =>
  sql<string>`coalesce(nullif(${person.name}, ''), ${person.email})`;

/**
 * Check-in at the door for native bookings. Staff who manage an event's responses
 * mark confirmed places as arrived and undo it; an attendee's QR code carries an
 * opaque random reference that only resolves for that staff scope.
 */
export class CheckInService {
  private readonly audit = new AuditRepository();
  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
    private readonly events: EventService,
    private readonly appUrl: string,
  ) {}

  /** The scan address a booking's QR code opens. */
  scanUrl(code: string) {
    return new URL(`/check-in/${code}`, this.appUrl).href;
  }

  async list(
    actor: TrustedActor,
    rawEventId: unknown,
    raw: unknown = {},
  ): Promise<CheckInList | CheckInUnchanged> {
    const eventId = z.uuid().parse(rawEventId);
    const input = checkInListSchema.parse(raw);
    const { organizationId } = await this.staff(actor, eventId);
    return this.db.transaction(
      async (tx) => {
        const confirmed = this.confirmed(organizationId, eventId);
        const counts = await this.counts(tx, confirmed);
        const revision = createHash("sha256")
          .update(JSON.stringify([counts, input.search ?? ""]))
          .digest("hex")
          .slice(0, 16);
        if (input.since === revision)
          return { revision, unchanged: true as const };
        const rows = await this.attendees(
          tx,
          and(
            confirmed,
            input.search
              ? ilike(
                  sql`concat_ws(' ', ${user.name}, ${user.email})`,
                  searchPattern(input.search),
                )
              : undefined,
          ),
          checkInListLimit + 1,
        );
        return {
          revision,
          unchanged: false as const,
          expected: counts.expected,
          arrived: counts.arrived,
          attendees: rows.slice(0, checkInListLimit),
          limited: rows.length > checkInListLimit,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async mark(
    actor: TrustedActor,
    rawEventId: unknown,
    rawRegistrationId: unknown,
    raw: unknown,
  ): Promise<CheckInMarked> {
    const eventId = z.uuid().parse(rawEventId);
    const registrationId = z.uuid().parse(rawRegistrationId);
    const { arrived } = checkInMarkSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      const { organizationId } = await this.staff(actor, eventId, tx);
      // The row lock orders this mark with cancellation and with another door.
      const [registration] = await tx
        .select()
        .from(eventRegistration)
        .where(
          and(
            eq(eventRegistration.id, registrationId),
            eq(eventRegistration.eventId, eventId),
            eq(eventRegistration.organizationId, organizationId),
          ),
        )
        .for("update");
      if (!registration)
        throw new DomainError(
          "REGISTRATION_NOT_FOUND",
          "This booking is unavailable.",
          404,
        );
      if (arrived && registration.status !== "confirmed")
        throw new DomainError(
          "REGISTRATION_CANCELLED",
          "This booking is cancelled, so it cannot be checked in.",
          409,
        );
      const [current] = await tx
        .select({ arrivedAt: eventCheckIn.arrivedAt })
        .from(eventCheckIn)
        .where(eq(eventCheckIn.registrationId, registrationId));
      if (arrived && !current?.arrivedAt) {
        const arrival = {
          arrivedAt: sqlNow(),
          arrivedBy: actor.userId,
          updatedAt: sqlNow(),
        };
        if (current)
          await tx
            .update(eventCheckIn)
            .set(arrival)
            .where(eq(eventCheckIn.registrationId, registrationId));
        else
          await tx.insert(eventCheckIn).values({
            registrationId,
            eventId,
            organizationId,
            registrationUserId: registration.userId,
            code: newCode(),
            ...arrival,
          });
      } else if (!arrived && current?.arrivedAt) {
        await tx
          .update(eventCheckIn)
          .set({ arrivedAt: null, arrivedBy: null, updatedAt: sqlNow() })
          .where(eq(eventCheckIn.registrationId, registrationId));
      } else {
        // Already as requested (another door got there first): report the current state.
        return this.result(tx, organizationId, eventId, registrationId);
      }
      await this.audit.record(tx, {
        organizationId,
        actorUserId: actor.userId,
        action: arrived ? "event.check_in.arrived" : "event.check_in.undone",
        targetId: registrationId,
      });
      return this.result(tx, organizationId, eventId, registrationId);
    });
  }

  /**
   * Where a scanned code leads for this person, or null. Unknown codes, other
   * events and missing staff scope all give the same null.
   */
  async resolve(actor: TrustedActor, rawCode: unknown) {
    const code = checkInCodeSchema.safeParse(rawCode);
    if (!code.success) return null;
    const [row] = await this.db
      .select({
        eventId: eventCheckIn.eventId,
        registrationId: eventCheckIn.registrationId,
      })
      .from(eventCheckIn)
      .where(eq(eventCheckIn.code, code.data));
    if (!row) return null;
    try {
      await this.staff(actor, row.eventId);
    } catch (error) {
      if (error instanceof DomainError) return null;
      throw error;
    }
    return row;
  }

  /** The attendee's own scan address for a confirmed booking; the code is made once. */
  async pass(actor: TrustedActor, rawRegistrationId: unknown) {
    requireVerifiedActor(actor);
    const registrationId = z.uuid().parse(rawRegistrationId);
    return this.db.transaction(async (tx) => {
      const [installed] = await tx
        .select({ organizationId: installation.organizationId })
        .from(installation)
        .where(eq(installation.id, 1));
      const [registration] = installed?.organizationId
        ? await tx
            .select()
            .from(eventRegistration)
            .where(
              and(
                eq(eventRegistration.id, registrationId),
                eq(eventRegistration.organizationId, installed.organizationId),
                eq(eventRegistration.userId, actor.userId),
              ),
            )
            .for("update")
        : [];
      if (!registration || registration.status !== "confirmed")
        throw new DomainError(
          "REGISTRATION_NOT_FOUND",
          "This booking is unavailable.",
          404,
        );
      const [existing] = await tx
        .select({ code: eventCheckIn.code })
        .from(eventCheckIn)
        .where(eq(eventCheckIn.registrationId, registrationId));
      if (existing) return this.scanUrl(existing.code);
      const code = newCode();
      await tx.insert(eventCheckIn).values({
        registrationId,
        eventId: registration.eventId,
        organizationId: registration.organizationId,
        registrationUserId: registration.userId,
        code,
      });
      return this.scanUrl(code);
    });
  }

  private async staff(
    actor: TrustedActor,
    eventId: string,
    executor: DatabaseExecutor = this.db,
  ) {
    const event = await this.events.detail(actor, eventId, executor);
    this.events.requireCapability(event, "events.responses.manage");
    const { organizationId } = await this.authorization.approved(
      actor,
      executor,
    );
    return { event, organizationId };
  }

  private confirmed(organizationId: string, eventId: string) {
    return and(
      eq(eventRegistration.organizationId, organizationId),
      eq(eventRegistration.eventId, eventId),
      eq(eventRegistration.status, "confirmed"),
    );
  }

  /** Counts plus the latest changes, so a poll can tell nothing moved. */
  private async counts(executor: DatabaseExecutor, confirmed: SQL | undefined) {
    const [row] = await executor
      .select({
        expected: count(),
        arrived: count(eventCheckIn.arrivedAt),
        latestBooking: max(eventRegistration.createdAt),
        latestChange: max(eventCheckIn.updatedAt),
      })
      .from(eventRegistration)
      .leftJoin(
        eventCheckIn,
        eq(eventCheckIn.registrationId, eventRegistration.id),
      )
      .where(confirmed);
    return {
      expected: Number(row.expected),
      arrived: Number(row.arrived),
      latestBooking: row.latestBooking
        ? new Date(row.latestBooking).toISOString()
        : null,
      latestChange: row.latestChange
        ? new Date(row.latestChange).toISOString()
        : null,
    };
  }

  private async attendees(
    executor: DatabaseExecutor,
    where: SQL | undefined,
    limit: number,
  ): Promise<CheckInAttendee[]> {
    const rows = await executor
      .select({
        id: eventRegistration.id,
        name: displayName(user),
        email: user.email,
        arrivedAt: eventCheckIn.arrivedAt,
        arrivedBy: sql<string | null>`case when ${arriver.id} is null then null else coalesce(nullif(${arriver.name}, ''), ${arriver.email}) end`,
      })
      .from(eventRegistration)
      .innerJoin(user, eq(user.id, eventRegistration.userId))
      .leftJoin(
        eventCheckIn,
        eq(eventCheckIn.registrationId, eventRegistration.id),
      )
      .leftJoin(arriver, eq(arriver.id, eventCheckIn.arrivedBy))
      .where(where)
      .orderBy(textOrder(displayName(user)), eventRegistration.id)
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      arrivedAt: row.arrivedAt ? new Date(row.arrivedAt).toISOString() : null,
      arrivedBy: row.arrivedBy,
    }));
  }

  private async result(
    tx: Transaction,
    organizationId: string,
    eventId: string,
    registrationId: string,
  ): Promise<CheckInMarked> {
    const confirmed = this.confirmed(organizationId, eventId);
    const counts: CheckInCounts = await this.counts(tx, confirmed);
    const [attendee] = await this.attendees(
      tx,
      and(
        eq(eventRegistration.organizationId, organizationId),
        eq(eventRegistration.eventId, eventId),
        eq(eventRegistration.id, registrationId),
      ),
      1,
    );
    return { expected: counts.expected, arrived: counts.arrived, attendee };
  }
}

function newCode() {
  return randomBytes(16).toString("base64url");
}
