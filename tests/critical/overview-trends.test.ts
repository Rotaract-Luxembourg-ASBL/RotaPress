import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { user } from "@schema/auth";
import { installation, membership } from "@schema/club";
import { clubEvent, eventManager } from "@schema/events";
import { form, formSubmission } from "@schema/forms";
import { eventRegistration, registrationSettings } from "@schema/registrations";
import {
  openTestDatabases,
  truncateCascade,
  type TestDatabases,
} from "../support/database";
import {
  AuthorizationService,
  type TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { FeatureService } from "../../src/core/features/FeatureService";
import { EventModuleService } from "../../src/features/events/EventModuleService";
import { EventService } from "../../src/features/events/EventService";
import { FormService } from "../../src/features/forms/FormService";
import { SubmissionService } from "../../src/features/forms/SubmissionService";
import { MembershipService } from "../../src/features/members/MembershipService";
import { OverviewTrendService } from "../../src/features/overview/OverviewTrendService";
import { trendWindows } from "../../src/features/overview/overview_trends";
import type { Database } from "../../src/infrastructure/database/client";

let databases: TestDatabases;
let migrator: Database;
let db: Database;
let authorization: AuthorizationService;
let forms: FormService;
let submissions: SubmissionService;
let overview: OverviewTrendService;
let members: MembershipService;
const answers = {
  name: "Synthetic visitor",
  email: "synthetic-visitor@example.test",
  message: "Synthetic message for Overview counts",
};

async function actor(label: string): Promise<TrustedActor> {
  // Service-only synthetic fixture; browser coverage uses real Better Auth OTP.
  const userId = randomUUID();
  const email = `${label}-${userId}@example.test`;
  await db.insert(user).values({
    id: userId,
    name: `Synthetic ${label}`,
    email,
    emailVerified: true,
  });
  return {
    userId,
    email,
    emailVerified: true,
    sessionId: randomUUID(),
    authenticatedAt: new Date(),
    authMethod: "email-otp",
  };
}

async function club() {
  const owner = await actor("overview-owner");
  const claim = randomBytes(32).toString("hex");
  await migrator.insert(installation).values({
    id: 1,
    nominatedEmail: owner.email,
    claimHash: createHash("sha256").update(claim).digest("hex"),
    claimExpiresAt: new Date(Date.now() + 60000),
  });
  await new InstallationService(new DatabaseInstallationStore(db)).complete(
    owner,
    {
      claim,
      name: "Synthetic Overview Club",
      tagline: "",
      description: "",
      locale: "en",
      timezone: "Europe/Luxembourg",
      accentColor: "#25636b",
    },
  );
  return { owner, scope: await authorization.require(owner, "forms.edit") };
}

async function published(owner: TrustedActor, id: string, revision: number) {
  await forms.publish(owner, id, { expectedRevision: revision });
  const [row] = await migrator
    .select({ versionId: form.publishedVersionId })
    .from(form)
    .where(eq(form.id, id));
  return { id, versionId: row.versionId! };
}

/**
 * A published event run by `manager` in `hours`, with an enquiry form and a
 * native registration form (`capacity` places, open).
 */
async function event(
  owner: TrustedActor,
  manager: TrustedActor,
  hours = 1,
  capacity: number | null = null,
) {
  const events = new EventService(db, authorization);
  const modules = new EventModuleService(db, events);
  const fields = {
    title: "Synthetic Overview event",
    description: "",
    startsAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
    endsAt: null,
    timezone: "Europe/Luxembourg",
    venue: "Synthetic hall",
    visibility: "public" as const,
  };
  let created = await events.create(owner, {
    ...fields,
    managerUserId: manager.userId,
  });
  for (const key of ["website", "forms"] as const)
    created = await modules.change(manager, {
      id: created.id,
      expectedVersion: created.version,
      key,
      operation: "enable",
      confirmed: true,
    });
  // Deliberate published-event fixture; browser journeys exercise publication.
  await db
    .update(clubEvent)
    .set({ published: fields, publishedAt: new Date() })
    .where(eq(clubEvent.id, created.id));
  const enquiry = await forms.createEventForm(manager, created.id, {
    kind: "event",
    title: "Synthetic enquiries",
  });
  const signUp = await forms.createEventForm(manager, created.id, {
    kind: "registration",
    title: "Synthetic registration",
  });
  // Settings fixture; RegistrationService's own rules are covered elsewhere.
  await migrator.insert(registrationSettings).values({
    eventId: created.id,
    organizationId: (await authorization.approved(owner)).organizationId,
    authority: "native",
    formId: signUp.id,
    capacity,
    open: true,
  });
  return {
    id: created.id,
    enquiry: await published(manager, enquiry.id, enquiry.draftRevision),
    registration: await published(manager, signUp.id, signUp.draftRevision),
  };
}

/** An approved membership, optionally with a role on one event's team. */
async function join(
  organizationId: string,
  person: TrustedActor,
  role: "editor" | "member",
  eventRole?: { eventId: string; role: "editor" | "registration-manager" },
) {
  await db.insert(membership).values({
    organizationId,
    userId: person.userId,
    role,
    status: "approved",
  });
  if (eventRole)
    await db.insert(eventManager).values({
      organizationId,
      userId: person.userId,
      ...eventRole,
    });
}

/** A UTC year boundary within the next hours would move an event out of this year. */
const sameYear = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).getUTCFullYear() ===
  new Date().getUTCFullYear();

/** Privileged fixture for a confirmed sign-up; RegistrationService is covered elsewhere. */
async function register(
  target: Awaited<ReturnType<typeof event>>,
  organizationId: string,
) {
  const person = await actor("guest");
  const submissionId = randomUUID();
  await migrator.insert(formSubmission).values({
    id: submissionId,
    organizationId,
    formId: target.registration.id,
    versionId: target.registration.versionId,
    requestId: randomUUID(),
    payloadHash: `synthetic-${randomUUID()}`,
    answers: {},
    submittedByUserId: person.userId,
  });
  await migrator.insert(eventRegistration).values({
    eventId: target.id,
    organizationId,
    formId: target.registration.id,
    submissionId,
    userId: person.userId,
    eventTitle: "Synthetic Overview event",
  });
}

async function enquire(target: { id: string; versionId: string }) {
  await submissions.submit(null, target.id, {
    versionId: target.versionId,
    requestId: randomUUID(),
    answers,
  });
}

beforeAll(async () => {
  databases = await openTestDatabases();
  ({ db, migrator } = databases);
  authorization = new AuthorizationService(db);
  forms = new FormService(db, authorization);
  submissions = new SubmissionService(
    db,
    authorization,
    new MembershipService(db, authorization),
  );
  overview = new OverviewTrendService(db, authorization);
  members = new MembershipService(db, authorization);
});

beforeEach(async () => {
  await truncateCascade(migrator);
});

afterAll(async () => {
  await databases?.close();
});

describe("Overview trend counts", () => {
  it("counts only the records each person's workspaces show", async () => {
    const { owner, scope } = await club();
    const organizationId = scope.organizationId;
    const editor = await actor("overview-editor");
    const manager = await actor("overview-manager");
    const applicant = await actor("overview-applicant");
    const outsider = await actor("overview-outsider");
    const plain = await actor("overview-member");
    await join(organizationId, editor, "editor");
    await join(organizationId, manager, "member");
    await join(organizationId, plain, "member");
    await db.insert(membership).values({
      organizationId,
      userId: applicant.userId,
      role: "member",
      status: "pending",
    });
    const contact = await forms.create(owner, { kind: "contact" });
    const website = await published(owner, contact.id, contact.draftRevision);
    await enquire(website);
    await enquire(website);
    const own = await event(owner, manager, 1, 10);
    const other = await event(owner, owner, 2);
    const helper = await actor("overview-event-editor");
    const registrar = await actor("overview-registrar");
    await join(organizationId, helper, "member", {
      eventId: own.id,
      role: "editor",
    });
    await join(organizationId, registrar, "member", {
      eventId: own.id,
      role: "registration-manager",
    });
    await enquire(own.enquiry);
    await enquire(other.enquiry);
    await register(own, organizationId);
    await register(own, organizationId);
    await register(other, organizationId);
    const ownThisYear = Number(sameYear(1));
    const ownSignUps = {
      eventId: own.id,
      authority: "native",
      capacity: 10,
      open: true,
      confirmedCount: 2,
    };

    const view = await overview.read(owner);
    // Registration submissions count once, as sign-ups, not as responses.
    expect(view.responses).toMatchObject({ last30: 4, previous30: 0 });
    expect(view.responses?.weekly.at(-1)).toBe(4);
    expect(view.signUps).toMatchObject({ last30: 3, year: 3 });
    // Soonest first, in one grouped count.
    expect(view.registrations).toEqual([
      ownSignUps,
      { ...ownSignUps, eventId: other.id, capacity: null, confirmedCount: 1 },
    ]);
    // Seven applications; six approved members. No approval date is kept.
    expect(view.applications).toMatchObject({ last30: 7 });
    expect(view.members?.approved).toBe(6);
    expect(view.members?.applicationsMonthly.at(-1)).toBe(7);
    expect(view.events).toMatchObject({
      held: 0,
      upcoming: ownThisYear + Number(sameYear(2)),
    });
    expect(view.weeks).toHaveLength(12);

    // An event manager sees only their own event, and no club-wide numbers.
    const team = await overview.read(manager);
    expect(team.responses).toMatchObject({ last30: 1 });
    expect(team.signUps).toMatchObject({ last30: 2 });
    expect(team.registrations).toEqual([ownSignUps]);
    expect(team.events).toMatchObject({ upcoming: ownThisYear });
    expect(team.applications).toBeNull();
    expect(team.members).toBeNull();

    // A registration manager handles that event's responses and sign-ups.
    expect(await overview.read(registrar)).toMatchObject({
      responses: { last30: 1 },
      signUps: { last30: 2 },
      registrations: [ownSignUps],
      events: { upcoming: ownThisYear },
      members: null,
    });
    // An event editor opens the event, but not its responses or sign-ups.
    expect(await overview.read(helper)).toMatchObject({
      responses: null,
      signUps: null,
      registrations: null,
      events: { upcoming: ownThisYear },
      applications: null,
      members: null,
    });

    // A website editor has no responses, members or events to count.
    expect(await overview.read(editor)).toMatchObject({
      responses: null,
      signUps: null,
      registrations: null,
      applications: null,
      members: null,
      events: null,
    });
    // Approval alone, without staff or event team access, opens nothing.
    for (const person of [plain, applicant, outsider])
      await expect(overview.read(person)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
  });

  it("leaves out the parts of a feature that is turned off", async () => {
    const { owner, scope } = await club();
    const manager = await actor("overview-manager");
    await join(scope.organizationId, manager, "member");
    const own = await event(owner, manager, 1, 10);
    await enquire(own.enquiry);
    await register(own, scope.organizationId);
    const features = new FeatureService(db, authorization);
    const turnOff = async (key: "forms" | "events") => {
      const current = (await features.workspace(owner)).features.find(
        (feature) => feature.key === key,
      )!;
      await features.configure(owner, {
        key,
        enabled: false,
        expectedVersion: current.version,
        confirmed: true,
      });
    };

    await turnOff("forms");
    const formsOff = await overview.read(owner);
    expect(formsOff.responses).toBeNull();
    expect(formsOff.signUps).toMatchObject({ last30: 1 });
    expect(formsOff.events).not.toBeNull();
    expect((await overview.read(manager)).responses).toBeNull();

    await turnOff("events");
    const eventsOff = await overview.read(owner);
    expect(eventsOff).toMatchObject({
      responses: null,
      signUps: null,
      registrations: null,
      events: null,
    });
    expect(eventsOff.members?.approved).toBe(2);
    // An event team member has no workspace left to open.
    await expect(overview.read(manager)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
  });

  it("lists the most recent applications first when asked", async () => {
    const { owner, scope } = await club();
    for (const [label, days] of [
      ["a-earlier", 2],
      ["z-later", 1],
    ] as const) {
      const person = await actor(label);
      await db.insert(membership).values({
        organizationId: scope.organizationId,
        userId: person.userId,
        role: "member",
        status: "pending",
        createdAt: new Date(Date.now() - days * 86_400_000),
      });
    }
    const first = async (sort?: string) =>
      (await members.query(owner, { status: "pending", pageSize: 1, sort }))
        .members[0]?.name;
    expect(await first()).toBe("Synthetic a-earlier");
    expect(await first("newest")).toBe("Synthetic z-later");
  });

  it("buckets weeks from Monday and months from the first, in UTC", () => {
    const windows = trendWindows(new Date("2026-12-09T10:00:00Z"));
    expect(windows.weeks.at(-1)?.start.toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    );
    expect(windows.weeks[0].start.toISOString()).toBe(
      "2026-09-21T00:00:00.000Z",
    );
    expect(windows.months[0].start.toISOString()).toBe(
      "2026-01-01T00:00:00.000Z",
    );
    expect(windows.months.at(-1)?.end.toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
    expect(windows.calendar[11].start.toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(windows.earliest.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});
