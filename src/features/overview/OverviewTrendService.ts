import "server-only";
import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  type Column,
  type SQL,
} from "drizzle-orm";
import { countWhere } from "@engine";
import { membership } from "@schema/club";
import { clubEvent, eventManager } from "@schema/events";
import { form, formSubmission } from "@schema/forms";
import { eventRegistration, registrationSettings } from "@schema/registrations";
import {
  AuthorizationService,
  DomainError,
  type DatabaseExecutor,
  type StaffAccess,
  type TrustedActor,
} from "../../core/authorization/AuthorizationService";
import type { Database } from "../../infrastructure/database/client";
import { EventService } from "../events/EventService";
import { InboxService } from "../forms/InboxService";
import {
  isoDate,
  trendWindows,
  type EventSignUps,
  type OverviewTrendsDto,
  type TrendSeries,
  type TrendWindow,
  type TrendWindows,
} from "./overview_trends";

const within = (column: Column, window: TrendWindow) =>
  window.end
    ? and(gte(column, window.start), lt(column, window.end))
    : gte(column, window.start);

/** One count per week, the two 30-day periods and this year. */
function trendFields(column: Column, windows: TrendWindows) {
  const fields: Record<string, SQL<number>> = {
    last30: countWhere(within(column, windows.last30)),
    previous30: countWhere(within(column, windows.previous30)),
    year: countWhere(within(column, windows.thisYear)),
  };
  windows.weeks.forEach((week, index) => {
    fields[`w${index}`] = countWhere(within(column, week));
  });
  return fields;
}

function toSeries(
  row: Record<string, unknown> | undefined,
  windows: TrendWindows,
): TrendSeries {
  const value = (key: string) => Number(row?.[key] ?? 0);
  return {
    weekly: windows.weeks.map((_, index) => value(`w${index}`)),
    last30: value("last30"),
    previous30: value("previous30"),
    year: value("year"),
  };
}

/** Events whose sign-ups the person manages: every event for club-wide managers. */
type SignUpScope = "all" | string[];

/** Enough upcoming events to cover the Overview's first five in every scope. */
const upcomingLimit = 10;

/** A part the person may not read, or whose feature is off, is left out. */
async function optional<T>(read: () => Promise<T | null>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
}

/**
 * Read-only counts for the administration Overview. It reuses the Response
 * center and event scopes, so a chart never counts a record its workspace hides.
 */
export class OverviewTrendService {
  private readonly inbox: InboxService;
  private readonly events: EventService;

  constructor(
    private readonly db: Database,
    private readonly authorization: AuthorizationService,
  ) {
    this.inbox = new InboxService(db, authorization);
    this.events = new EventService(db, authorization);
  }

  async read(
    actor: TrustedActor,
    now = new Date(),
  ): Promise<OverviewTrendsDto> {
    const windows = trendWindows(now);
    return this.db.transaction(
      async (tx) => {
        const access = await this.authorization.approved(actor, tx);
        await this.requireStaff(actor, access, tx);
        const responses = await optional(() =>
          this.responses(actor, tx, windows),
        );
        const scope = await optional(() => this.signUpScope(actor, access, tx));
        const signUps =
          scope && (await this.signUps(scope, access, tx, windows));
        const registrations =
          scope && (await this.registrations(scope, access, tx, windows));
        const people = await optional(() => this.members(actor, tx, windows));
        const events = await optional(() =>
          this.calendar(actor, access, tx, windows),
        );
        return {
          weeks: windows.weeks.map((week) => isoDate(week.start)),
          months: windows.months.map((month) => isoDate(month.start)),
          year: windows.year,
          responses,
          signUps,
          registrations,
          applications: people?.applications ?? null,
          members: people?.members ?? null,
          events,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  /** Staff administration, or an event team role, as for the Events workspace. */
  private async requireStaff(
    actor: TrustedActor,
    access: StaffAccess,
    tx: DatabaseExecutor,
  ) {
    if (access.capabilities.includes("admin.access")) return;
    if (
      (await this.authorization.features.enabled(
        access.organizationId,
        "events",
        tx,
      )) &&
      (await this.assignments(actor, access, tx).limit(1)).length
    )
      return;
    throw new DomainError(
      "ACCESS_DENIED",
      "Your current membership does not permit this operation.",
    );
  }

  /** Events the person is assigned to, in any event team role. */
  private assignments(
    actor: TrustedActor,
    access: StaffAccess,
    tx: DatabaseExecutor,
  ) {
    return tx
      .select({ id: eventManager.eventId })
      .from(eventManager)
      .where(
        and(
          eq(eventManager.organizationId, access.organizationId),
          eq(eventManager.userId, actor.userId),
        ),
      );
  }

  private async responses(
    actor: TrustedActor,
    tx: DatabaseExecutor,
    windows: TrendWindows,
  ) {
    const scope = await this.inbox.scope(actor, tx);
    const [row] = await tx
      .select(trendFields(formSubmission.createdAt, windows))
      .from(formSubmission)
      .innerJoin(
        form,
        and(
          eq(form.id, formSubmission.formId),
          eq(form.organizationId, formSubmission.organizationId),
        ),
      )
      .where(
        and(
          scope.formScope,
          eq(formSubmission.organizationId, scope.organizationId),
          inArray(form.kind, ["contact", "event"]),
          gte(formSubmission.createdAt, windows.earliest),
        ),
      );
    return toSeries(row, windows);
  }

  private async signUpScope(
    actor: TrustedActor,
    access: StaffAccess,
    tx: DatabaseExecutor,
  ): Promise<SignUpScope | null> {
    if (!access.capabilities.includes("events.manage")) {
      const ids = await this.events.responseEventIds(actor, tx);
      return ids.length ? ids : null;
    }
    await this.authorization.features.require(
      access.organizationId,
      "events",
      tx,
    );
    return "all";
  }

  private async signUps(
    scope: SignUpScope,
    access: StaffAccess,
    tx: DatabaseExecutor,
    windows: TrendWindows,
  ) {
    const [row] = await tx
      .select(trendFields(eventRegistration.createdAt, windows))
      .from(eventRegistration)
      .where(
        and(
          eq(eventRegistration.organizationId, access.organizationId),
          eq(eventRegistration.status, "confirmed"),
          scope === "all"
            ? undefined
            : inArray(eventRegistration.eventId, scope),
          gte(eventRegistration.createdAt, windows.earliest),
        ),
      );
    return toSeries(row, windows);
  }

  /** One grouped count for the next upcoming events in the same scope. */
  private async registrations(
    scope: SignUpScope,
    access: StaffAccess,
    tx: DatabaseExecutor,
    windows: TrendWindows,
  ): Promise<EventSignUps[]> {
    const rows = await tx
      .select({
        eventId: registrationSettings.eventId,
        capacity: registrationSettings.capacity,
        open: registrationSettings.open,
        confirmedCount: count(eventRegistration.id),
      })
      .from(registrationSettings)
      .innerJoin(
        clubEvent,
        and(
          eq(clubEvent.id, registrationSettings.eventId),
          eq(clubEvent.organizationId, registrationSettings.organizationId),
        ),
      )
      .leftJoin(
        eventRegistration,
        and(
          eq(eventRegistration.eventId, registrationSettings.eventId),
          eq(
            eventRegistration.organizationId,
            registrationSettings.organizationId,
          ),
          eq(eventRegistration.status, "confirmed"),
        ),
      )
      .where(
        and(
          eq(registrationSettings.organizationId, access.organizationId),
          eq(registrationSettings.authority, "native"),
          isNull(clubEvent.archivedAt),
          isNull(clubEvent.cancelledAt),
          gte(clubEvent.startsAt, windows.now),
          scope === "all" ? undefined : inArray(clubEvent.id, scope),
        ),
      )
      .groupBy(
        registrationSettings.eventId,
        registrationSettings.capacity,
        registrationSettings.open,
        clubEvent.startsAt,
      )
      .orderBy(asc(clubEvent.startsAt), asc(registrationSettings.eventId))
      .limit(upcomingLimit);
    return rows.map((row) => ({
      eventId: row.eventId,
      authority: "native",
      capacity: row.capacity,
      open: Boolean(row.open),
      confirmedCount: Number(row.confirmedCount),
    }));
  }

  private async members(
    actor: TrustedActor,
    tx: DatabaseExecutor,
    windows: TrendWindows,
  ) {
    const access = await this.authorization.require(
      actor,
      "members.review",
      tx,
    );
    const fields: Record<string, SQL<number>> = {
      ...trendFields(membership.createdAt, windows),
      approved: countWhere(eq(membership.status, "approved")),
    };
    windows.months.forEach((month, index) => {
      fields[`m${index}`] = countWhere(within(membership.createdAt, month));
    });
    const [row] = await tx
      .select(fields)
      .from(membership)
      .where(eq(membership.organizationId, access.organizationId));
    const value = (key: string) => Number(row?.[key] ?? 0);
    return {
      applications: toSeries(row, windows),
      members: {
        approved: value("approved"),
        applicationsMonthly: windows.months.map((_, index) =>
          value(`m${index}`),
        ),
      },
    };
  }

  /** Published events of this year the person may open in Events. */
  private async calendar(
    actor: TrustedActor,
    access: StaffAccess,
    tx: DatabaseExecutor,
    windows: TrendWindows,
  ) {
    await this.authorization.features.require(
      access.organizationId,
      "events",
      tx,
    );
    const manager = access.capabilities.includes("events.manage");
    const assigned = () => this.assignments(actor, access, tx);
    if (!manager && !(await assigned().limit(1)).length) return null;
    const year = {
      start: windows.calendar[0].start,
      end: windows.calendar[11].end,
    };
    const fields: Record<string, SQL<number>> = {
      held: countWhere(
        within(clubEvent.startsAt, { start: year.start, end: windows.now }),
      ),
      upcoming: countWhere(
        within(clubEvent.startsAt, { start: windows.now, end: year.end }),
      ),
    };
    windows.calendar.forEach((month, index) => {
      fields[`c${index}`] = countWhere(within(clubEvent.startsAt, month));
    });
    const [row] = await tx
      .select(fields)
      .from(clubEvent)
      .where(
        and(
          eq(clubEvent.organizationId, access.organizationId),
          isNull(clubEvent.archivedAt),
          isNull(clubEvent.cancelledAt),
          isNotNull(clubEvent.publishedAt),
          within(clubEvent.startsAt, year),
          manager ? undefined : inArray(clubEvent.id, assigned()),
        ),
      );
    const value = (key: string) => Number(row?.[key] ?? 0);
    return {
      monthly: windows.calendar.map((_, index) => value(`c${index}`)),
      held: value("held"),
      upcoming: value("upcoming"),
    };
  }
}
