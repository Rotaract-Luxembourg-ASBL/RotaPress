import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { auditEntry, membership } from "@schema/club";
import { clubEvent } from "@schema/events";
import { clubFeature } from "@schema/features";
import { eventCheckIn } from "@schema/registrations";
import type {
  AuthorizationService,
  StaffAccess,
  TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import type { Database } from "../../src/infrastructure/database/client";
import { FormService } from "../../src/features/forms/FormService";
import { MembershipService } from "../../src/features/members/MembershipService";
import { EventService } from "../../src/features/events/EventService";
import { EventModuleService } from "../../src/features/events/EventModuleService";
import { RegistrationService } from "../../src/features/events/RegistrationService";
import { CheckInService } from "../../src/features/events/CheckInService";
import { EventCancellationService } from "../../src/features/events/EventCancellationService";
import type {
  CheckInList,
  CheckInUnchanged,
} from "../../src/features/events/check_in_schemas";

type Context = {
  db: Database;
  authorization: AuthorizationService;
  events: EventService;
  club: () => Promise<{
    owner: TrustedActor;
    manager: TrustedActor;
    scope: StaffAccess;
  }>;
  actor: (label: string) => Promise<TrustedActor>;
};
type EventRole = "editor" | "registration-manager";
const appUrl = "https://club.example.test";
const fields = {
  title: "Synthetic door event",
  description: "Published description",
  startsAt: "2026-12-05T18:00:00Z",
  endsAt: null,
  timezone: "Europe/Luxembourg",
  venue: "Synthetic hall",
  visibility: "public" as const,
};

export function eventCheckInChecks(get: () => Context) {
  async function setup() {
    const { db, authorization, events, club, actor } = get();
    const people = await club();
    const forms = new FormService(db, authorization);
    const members = new MembershipService(db, authorization, forms);
    const registrations = new RegistrationService(db, authorization, members);
    const modules = new EventModuleService(db, events);
    const checkIn = new CheckInService(db, authorization, events, appUrl);
    const create = async (title: string) => {
      const event = await events.create(people.owner, {
        ...fields,
        title,
        managerUserId: people.manager.userId,
      });
      for (const key of ["website", "forms", "registration"] as const)
        await modules.change(people.manager, {
          id: event.id,
          expectedVersion: (await events.detail(people.manager, event.id))
            .version,
          key,
          operation: "enable",
          confirmed: true,
          suspendDependents: false,
        });
      // A published event is a deliberate fixture; the browser uses the real CMS action.
      await db
        .update(clubEvent)
        .set({ published: { ...fields, title }, publishedAt: new Date() })
        .where(eq(clubEvent.id, event.id));
      const draft = await forms.createEventForm(people.manager, event.id, {
        kind: "registration",
        title: "Reserve a place",
      });
      await forms.updateSettings(people.manager, draft.id, {
        recipients: ["synthetic-reviewer@example.test"],
        retentionDays: null,
      });
      const form = await forms.publish(people.manager, draft.id, {
        expectedRevision: draft.draftRevision,
      });
      await registrations.configure(people.manager, event.id, {
        expectedVersion: 0,
        authority: "native",
        formId: form.id,
        capacity: null,
        open: true,
        confirmed: true,
      });
      return { id: event.id, versionId: form.publishedVersionId! };
    };
    const door = await create("Synthetic door event");
    const other = await create("Synthetic other event");
    const book = async (
      event: { id: string; versionId: string },
      label: string,
    ) => {
      const guest = await actor(label);
      const receipt = await registrations.register(guest, event.id, {
        versionId: event.versionId,
        requestId: randomUUID(),
        answers: { name: `Synthetic ${label}` },
      });
      return { guest, id: receipt.registration.id };
    };
    const member = async (label: string) => {
      const person = await actor(label);
      await db.insert(membership).values({
        organizationId: people.scope.organizationId,
        userId: person.userId,
        role: "member",
        status: "approved",
      });
      return person;
    };
    const grant = async (eventId: string, person: TrustedActor, role: EventRole) =>
      events.changeEditor(people.manager, {
        id: eventId,
        expectedVersion: (await events.detail(people.manager, eventId)).version,
        userId: person.userId,
        role,
        operation: "grant",
        confirmed: true,
      });
    const full = (result: CheckInList | CheckInUnchanged) => {
      if (result.unchanged) throw new Error("Expected a full check-in list");
      return result;
    };
    const audits = (action: string, targetId: string) =>
      db
        .select()
        .from(auditEntry)
        .where(and(eq(auditEntry.action, action), eq(auditEntry.targetId, targetId)));
    return {
      db,
      authorization,
      events,
      ...people,
      registrations,
      checkIn,
      door,
      other,
      book,
      member,
      grant,
      full,
      audits,
    };
  }

  it("C07 lets an event's response managers check people in and undo it, and no one else", async () => {
    const s = await setup();
    const editor = await s.member("door-editor");
    const reviewer = await s.member("door-reviewer");
    const bystander = await s.member("door-bystander");
    await s.grant(s.door.id, editor, "editor");
    await s.grant(s.door.id, reviewer, "registration-manager");
    const ana = await s.book(s.door, "check-in-ana");
    const ben = await s.book(s.door, "check-in-ben");
    const elsewhere = await s.book(s.other, "check-in-elsewhere");

    for (const person of [editor, bystander, ana.guest]) {
      await expect(s.checkIn.list(person, s.door.id)).rejects.toMatchObject({
        status: expect.any(Number),
      });
      await expect(
        s.checkIn.mark(person, s.door.id, ana.id, { arrived: true }),
      ).rejects.toMatchObject({ status: expect.any(Number) });
    }
    await expect(s.checkIn.list(editor, s.door.id)).rejects.toMatchObject({
      code: "EVENT_ACCESS_DENIED",
    });
    // A response manager of one event has no say over another event's door.
    await expect(s.checkIn.list(reviewer, s.other.id)).rejects.toThrow();
    await expect(
      s.checkIn.mark(reviewer, s.other.id, elsewhere.id, { arrived: true }),
    ).rejects.toThrow();
    // The registration must belong to the event in the address.
    await expect(
      s.checkIn.mark(s.manager, s.other.id, ana.id, { arrived: true }),
    ).rejects.toMatchObject({ code: "REGISTRATION_NOT_FOUND", status: 404 });
    await expect(
      s.checkIn.mark(reviewer, s.door.id, ana.id, { arrived: "yes" }),
    ).rejects.toThrow();
    expect(await s.db.select().from(eventCheckIn)).toHaveLength(0);

    const before = s.full(await s.checkIn.list(reviewer, s.door.id));
    expect(before).toMatchObject({ expected: 2, arrived: 0, limited: false });
    expect(before.attendees.map((row) => row.id).sort()).toEqual(
      [ana.id, ben.id].sort(),
    );
    expect(
      await s.checkIn.list(reviewer, s.door.id, { since: before.revision }),
    ).toEqual({ revision: before.revision, unchanged: true });

    const marked = await s.checkIn.mark(reviewer, s.door.id, ana.id, {
      arrived: true,
    });
    expect(marked).toMatchObject({
      expected: 2,
      arrived: 1,
      attendee: { id: ana.id, arrivedBy: "Synthetic door-reviewer" },
    });
    expect(marked.attendee.arrivedAt).not.toBeNull();
    const [stored] = await s.db
      .select()
      .from(eventCheckIn)
      .where(eq(eventCheckIn.registrationId, ana.id));
    expect(stored).toMatchObject({
      eventId: s.door.id,
      registrationUserId: ana.guest.userId,
      arrivedBy: reviewer.userId,
    });
    expect(stored.code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // A second door marking the same person changes nothing and writes no audit.
    const again = await s.checkIn.mark(s.manager, s.door.id, ana.id, {
      arrived: true,
    });
    expect(again.attendee).toEqual(marked.attendee);
    expect(await s.audits("event.check_in.arrived", ana.id)).toHaveLength(1);

    const after = s.full(
      await s.checkIn.list(reviewer, s.door.id, { since: before.revision }),
    );
    expect(after.revision).not.toBe(before.revision);
    expect(after).toMatchObject({ expected: 2, arrived: 1 });
    const searched = s.full(
      await s.checkIn.list(reviewer, s.door.id, { search: "ben" }),
    );
    expect(searched.attendees.map((row) => row.id)).toEqual([ben.id]);
    expect(searched.arrived).toBe(1);

    const undone = await s.checkIn.mark(reviewer, s.door.id, ana.id, {
      arrived: false,
    });
    expect(undone).toMatchObject({
      arrived: 0,
      attendee: { id: ana.id, arrivedAt: null, arrivedBy: null },
    });
    expect(await s.audits("event.check_in.undone", ana.id)).toHaveLength(1);
    await s.checkIn.mark(reviewer, s.door.id, ana.id, { arrived: false });
    expect(await s.audits("event.check_in.undone", ana.id)).toHaveLength(1);
    const [kept] = await s.db
      .select()
      .from(eventCheckIn)
      .where(eq(eventCheckIn.registrationId, ana.id));
    expect(kept).toMatchObject({ code: stored.code, arrivedAt: null, arrivedBy: null });
    // The event's manager can check in too, and so can a club owner who
    // manages every event without being assigned to this one.
    expect(
      (await s.checkIn.mark(s.manager, s.door.id, ben.id, { arrived: true }))
        .arrived,
    ).toBe(1);
    const byOwner = await s.checkIn.mark(s.owner, s.door.id, ana.id, {
      arrived: true,
    });
    expect(byOwner).toMatchObject({
      arrived: 2,
      attendee: { arrivedBy: "Synthetic event-owner" },
    });
  });

  it("C07 records one arrival when two doors check in the same person at once", async () => {
    const s = await setup();
    const reviewer = await s.member("race-reviewer");
    await s.grant(s.door.id, reviewer, "registration-manager");
    const gil = await s.book(s.door, "check-in-gil");
    const results = await Promise.all([
      s.checkIn.mark(reviewer, s.door.id, gil.id, { arrived: true }),
      s.checkIn.mark(s.manager, s.door.id, gil.id, { arrived: true }),
    ]);
    expect(results.map((result) => result.arrived)).toEqual([1, 1]);
    expect(results[0].attendee.arrivedAt).toBe(results[1].attendee.arrivedAt);
    expect(
      await s.db
        .select()
        .from(eventCheckIn)
        .where(eq(eventCheckIn.registrationId, gil.id)),
    ).toHaveLength(1);
    expect(await s.audits("event.check_in.arrived", gil.id)).toHaveLength(1);
  });

  it("C07 keeps an archived or cancelled event's list readable and refuses check-in and undo", async () => {
    const s = await setup();
    const reviewer = await s.member("closed-reviewer");
    await s.grant(s.door.id, reviewer, "registration-manager");
    await s.grant(s.other.id, reviewer, "registration-manager");
    const hana = await s.book(s.door, "check-in-hana");
    const ivo = await s.book(s.door, "check-in-ivo");
    await s.checkIn.mark(reviewer, s.door.id, hana.id, { arrived: true });
    const code = /\/check-in\/(.+)$/.exec(await s.checkIn.pass(ivo.guest, ivo.id))![1];
    await s.events.archive(s.owner, {
      id: s.door.id,
      expectedVersion: (await s.events.detail(s.owner, s.door.id)).version,
    });
    for (const [id, arrived] of [
      [ivo.id, true],
      [hana.id, false],
    ] as const)
      await expect(
        s.checkIn.mark(reviewer, s.door.id, id, { arrived }),
      ).rejects.toMatchObject({ code: "EVENT_ARCHIVED", status: 409 });
    expect(s.full(await s.checkIn.list(reviewer, s.door.id))).toMatchObject({
      expected: 2,
      arrived: 1,
    });
    expect(await s.checkIn.resolve(reviewer, code)).toMatchObject({
      registrationId: ivo.id,
    });

    const jo = await s.book(s.other, "check-in-jo");
    const kim = await s.book(s.other, "check-in-kim");
    await s.checkIn.mark(reviewer, s.other.id, jo.id, { arrived: true });
    await new EventCancellationService(
      s.db,
      s.authorization,
      s.events,
      s.registrations,
    ).cancel(s.manager, {
      id: s.other.id,
      expectedVersion: (await s.events.detail(s.manager, s.other.id)).version,
      expectedConfirmed: 2,
      confirmed: true,
    });
    for (const [id, arrived] of [
      [kim.id, true],
      [jo.id, false],
    ] as const)
      await expect(
        s.checkIn.mark(reviewer, s.other.id, id, { arrived }),
      ).rejects.toMatchObject({ code: "EVENT_CANCELLED", status: 409 });
    expect(s.full(await s.checkIn.list(reviewer, s.other.id))).toMatchObject({
      expected: 0,
      arrived: 0,
    });
    const [kept] = await s.db
      .select()
      .from(eventCheckIn)
      .where(eq(eventCheckIn.registrationId, jo.id));
    expect(kept.arrivedBy).toBe(reviewer.userId);
  });

  it("C07 closes check-in and scans while the Events feature is off", async () => {
    const s = await setup();
    const reviewer = await s.member("feature-reviewer");
    await s.grant(s.door.id, reviewer, "registration-manager");
    const lea = await s.book(s.door, "check-in-lea");
    const code = /\/check-in\/(.+)$/.exec(await s.checkIn.pass(lea.guest, lea.id))![1];
    expect(await s.checkIn.resolve(reviewer, code)).not.toBeNull();
    await s.db.insert(clubFeature).values({
      organizationId: s.scope.organizationId,
      key: "events",
      enabled: false,
      version: 1,
      lastDisabledAt: new Date(),
    });
    for (const person of [reviewer, s.owner]) {
      await expect(s.checkIn.list(person, s.door.id)).rejects.toMatchObject({
        code: "FEATURE_DISABLED",
      });
      await expect(
        s.checkIn.mark(person, s.door.id, lea.id, { arrived: true }),
      ).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
      expect(await s.checkIn.resolve(person, code)).toBeNull();
    }
    expect(await s.db.select().from(eventCheckIn)).toEqual([
      expect.objectContaining({ registrationId: lea.id, arrivedAt: null }),
    ]);
  });

  it("C07 always returns a scanned booking, even past the list limit", async () => {
    const s = await setup();
    const reviewer = await s.member("limit-reviewer");
    await s.grant(s.door.id, reviewer, "registration-manager");
    // A list limit of one stands in for a door list longer than 2,000 people.
    const short = new CheckInService(
      s.db,
      s.authorization,
      s.events,
      "https://club.example.test",
      1,
    );
    await s.book(s.door, "check-in-amy");
    const zed = await s.book(s.door, "check-in-zed");
    const yan = await s.book(s.door, "check-in-yan");
    const elsewhere = await s.book(s.other, "check-in-far");
    await s.registrations.cancel(yan.guest, yan.id, { confirmed: true });

    const list = s.full(
      await short.list(reviewer, s.door.id, { attendee: zed.id }),
    );
    expect(list).toMatchObject({ expected: 2, limited: true });
    expect(list.attendees.map((row) => row.id)).not.toContain(zed.id);
    expect(list.scanned).toMatchObject({
      cancelled: false,
      attendee: { id: zed.id, name: "Synthetic check-in-zed", arrivedAt: null },
    });
    const marked = await short.mark(reviewer, s.door.id, zed.id, {
      arrived: true,
    });
    expect(marked.attendee.id).toBe(zed.id);
    const after = s.full(
      await short.list(reviewer, s.door.id, {
        attendee: zed.id,
        since: list.revision,
      }),
    );
    expect(after.scanned?.attendee.arrivedBy).toBe("Synthetic limit-reviewer");
    expect(
      s.full(await short.list(reviewer, s.door.id, { attendee: yan.id }))
        .scanned,
    ).toMatchObject({ cancelled: true, attendee: { id: yan.id } });
    // Another event's booking is not this event's to show.
    expect(
      s.full(await short.list(reviewer, s.door.id, { attendee: elsewhere.id }))
        .scanned,
    ).toBeNull();
    expect(s.full(await short.list(reviewer, s.door.id)).scanned).toBeUndefined();
  });

  it("C07 refuses check-in for cancelled bookings and drops them from the count", async () => {
    const s = await setup();
    const reviewer = await s.member("cancel-reviewer");
    await s.grant(s.door.id, reviewer, "registration-manager");
    const cara = await s.book(s.door, "check-in-cara");
    const dan = await s.book(s.door, "check-in-dan");
    await s.checkIn.mark(reviewer, s.door.id, cara.id, { arrived: true });
    await s.registrations.cancel(cara.guest, cara.id, { confirmed: true });
    await s.registrations.cancel(dan.guest, dan.id, { confirmed: true });

    const list = s.full(await s.checkIn.list(reviewer, s.door.id));
    expect(list).toMatchObject({ expected: 0, arrived: 0, attendees: [] });
    for (const id of [cara.id, dan.id])
      await expect(
        s.checkIn.mark(reviewer, s.door.id, id, { arrived: true }),
      ).rejects.toMatchObject({ code: "REGISTRATION_CANCELLED", status: 409 });
    // Staff may still correct an arrival recorded before the cancellation.
    const undone = await s.checkIn.mark(reviewer, s.door.id, cara.id, {
      arrived: false,
    });
    expect(undone).toMatchObject({
      expected: 0,
      arrived: 0,
      attendee: { id: cara.id, arrivedAt: null, arrivedBy: null },
    });
    const rows = await s.db
      .select()
      .from(eventCheckIn)
      .where(eq(eventCheckIn.eventId, s.door.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ registrationId: cara.id, arrivedAt: null });
  });

  it("C07 gives each confirmed booking an opaque QR reference that only scoped staff can use", async () => {
    const s = await setup();
    const editor = await s.member("qr-editor");
    const reviewer = await s.member("qr-reviewer");
    const otherReviewer = await s.member("qr-other-reviewer");
    await s.grant(s.door.id, editor, "editor");
    await s.grant(s.door.id, reviewer, "registration-manager");
    await s.grant(s.other.id, otherReviewer, "registration-manager");
    const eva = await s.book(s.door, "check-in-eva");
    const finn = await s.book(s.door, "check-in-finn");

    const url = await s.checkIn.pass(eva.guest, eva.id);
    const match = /^https:\/\/club\.example\.test\/check-in\/([A-Za-z0-9_-]{22})$/.exec(url);
    expect(match).not.toBeNull();
    const code = match![1];
    expect(url).not.toContain(eva.id);
    expect(url).not.toContain(eva.id.replaceAll("-", ""));
    expect(await s.checkIn.pass(eva.guest, eva.id)).toBe(url);
    expect(await s.checkIn.pass(finn.guest, finn.id)).not.toBe(url);
    // Only the booking's own person can fetch its code.
    for (const person of [finn.guest, reviewer, s.manager])
      await expect(s.checkIn.pass(person, eva.id)).rejects.toMatchObject({
        code: "REGISTRATION_NOT_FOUND",
        status: 404,
      });
    await expect(s.checkIn.pass(eva.guest, randomUUID())).rejects.toMatchObject({
      status: 404,
    });

    // Scoped staff go on to that booking on the event's Check-in page.
    const target = {
      eventId: s.door.id,
      registrationId: eva.id,
      destination: `/admin/events/${s.door.id}?tab=check-in&attendee=${eva.id}`,
    };
    expect(await s.checkIn.resolve(reviewer, code)).toEqual(target);
    expect(await s.checkIn.resolve(s.manager, code)).toEqual(target);
    for (const person of [editor, otherReviewer, eva.guest, finn.guest])
      expect(await s.checkIn.resolve(person, code)).toBeNull();
    for (const probe of [eva.id, "short", `${code}x`, "A".repeat(22)])
      expect(await s.checkIn.resolve(reviewer, probe)).toBeNull();

    // Checking in keeps the code the attendee already holds.
    await s.checkIn.mark(reviewer, s.door.id, eva.id, { arrived: true });
    expect(await s.checkIn.pass(eva.guest, eva.id)).toBe(url);

    await s.registrations.cancel(finn.guest, finn.id, { confirmed: true });
    await expect(s.checkIn.pass(finn.guest, finn.id)).rejects.toMatchObject({
      status: 404,
    });
  });
}
