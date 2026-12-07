import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { user } from "@schema/auth";
import { installation, membership } from "@schema/club";
import { clubEvent } from "@schema/events";
import { form, formSubmission } from "@schema/forms";
import { eventRegistration } from "@schema/registrations";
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

/** A published event run by `manager`, with an enquiry form and a registration form. */
async function event(owner: TrustedActor, manager: TrustedActor) {
  const events = new EventService(db, authorization);
  const modules = new EventModuleService(db, events);
  const fields = {
    title: "Synthetic Overview event",
    description: "",
    startsAt: new Date(Date.now() + 3_600_000).toISOString(),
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
  return {
    id: created.id,
    enquiry: await published(manager, enquiry.id, enquiry.draftRevision),
    registration: await published(manager, signUp.id, signUp.draftRevision),
  };
}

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
    const editor = await actor("overview-editor");
    const manager = await actor("overview-manager");
    const applicant = await actor("overview-applicant");
    const outsider = await actor("overview-outsider");
    for (const [person, role, status] of [
      [editor, "editor", "approved"],
      [manager, "member", "approved"],
      [applicant, "member", "pending"],
    ] as const)
      await db.insert(membership).values({
        organizationId: scope.organizationId,
        userId: person.userId,
        role,
        status,
      });
    const contact = await forms.create(owner, { kind: "contact" });
    const website = await published(owner, contact.id, contact.draftRevision);
    await enquire(website);
    await enquire(website);
    const own = await event(owner, manager);
    const other = await event(owner, owner);
    await enquire(own.enquiry);
    await enquire(other.enquiry);
    await register(own, scope.organizationId);
    await register(own, scope.organizationId);
    await register(other, scope.organizationId);
    const thisYear =
      new Date(Date.now() + 3_600_000).getUTCFullYear() ===
      new Date().getUTCFullYear();

    const view = await overview.read(owner);
    // Registration submissions count once, as sign-ups, not as responses.
    expect(view.responses).toMatchObject({ last30: 4, previous30: 0 });
    expect(view.responses?.weekly.at(-1)).toBe(4);
    expect(view.signUps).toMatchObject({ last30: 3, year: 3 });
    expect(view.applications).toMatchObject({ last30: 4 });
    expect(view.members).toMatchObject({ approved: 3, last30: 3 });
    expect(view.events).toMatchObject(
      thisYear ? { held: 0, upcoming: 2 } : { held: 0, upcoming: 0 },
    );
    expect(view.weeks).toHaveLength(12);

    // An event manager sees only their own event, and no club-wide numbers.
    const team = await overview.read(manager);
    expect(team.responses).toMatchObject({ last30: 1 });
    expect(team.signUps).toMatchObject({ last30: 2 });
    expect(team.events).toMatchObject({ upcoming: thisYear ? 1 : 0 });
    expect(team.applications).toBeNull();
    expect(team.members).toBeNull();

    // A website editor has no responses, members or events to count.
    expect(await overview.read(editor)).toMatchObject({
      responses: null,
      signUps: null,
      applications: null,
      members: null,
      events: null,
    });
    await expect(overview.read(applicant)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(overview.read(outsider)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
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
