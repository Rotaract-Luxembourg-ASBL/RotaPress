import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import * as schema from "@schema";
import {
  openTestDatabases,
  truncateCascade,
  type TestDatabases,
} from "../support/database";
import {
  AuthorizationService,
  type TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { signInDestination } from "../../src/core/auth/sign_in_destination";
import { isMemberPortalHref } from "../../src/ui/member-portal-links";
import { FeatureService } from "../../src/core/features/FeatureService";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { MemberAccountService } from "../../src/features/members/MemberAccountService";
import { EventService } from "../../src/features/events/EventService";
import { MembershipService } from "../../src/features/members/MembershipService";
import { FormService } from "../../src/features/forms/FormService";
import { SubmissionService } from "../../src/features/forms/SubmissionService";
import { starterDefinition } from "../../src/features/forms/form_schemas";
import type { Database } from "../../src/infrastructure/database/client";

let databases: TestDatabases;
let migrator: Database;
let db: Database;
let authorization: AuthorizationService;
beforeAll(async () => {
  databases = await openTestDatabases();
  ({ db, migrator } = databases);
  authorization = new AuthorizationService(db);
});
beforeEach(async () => {
  await truncateCascade(migrator);
});
afterAll(async () => {
  await databases?.close();
});

async function identity(label: string): Promise<TrustedActor> {
  const id = randomUUID();
  const email = `${label}-${id}@example.test`;
  await db
    .insert(schema.user)
    .values({ id, name: label, email, emailVerified: true });
  // Domain-service fixture only. Browser acceptance uses real Better Auth OTP sessions.
  return {
    userId: id,
    email,
    emailVerified: true,
    sessionId: randomUUID(),
    authenticatedAt: new Date(),
    authMethod: "email-otp",
  };
}

async function club() {
  const owner = await identity("owner");
  const claim = randomBytes(32).toString("hex");
  await migrator.insert(schema.installation).values({
    id: 1,
    nominatedEmail: owner.email,
    claimHash: createHash("sha256").update(claim).digest("hex"),
    claimExpiresAt: new Date(Date.now() + 60000),
  });
  await new InstallationService(new DatabaseInstallationStore(db)).complete(
    owner,
    {
      claim,
      name: "Synthetic Portal Club",
      tagline: "",
      description: "",
      locale: "en",
      timezone: "Europe/Luxembourg",
      accentColor: "#25636b",
    },
  );
  const { organizationId } = await authorization.require(
    owner,
    "settings.manage",
  );
  const join = async (
    label: string,
    role: "editor" | "member",
    status: "approved" | "pending" = "approved",
  ) => {
    const person = await identity(label);
    await db
      .insert(schema.membership)
      .values({ organizationId, userId: person.userId, role, status });
    return person;
  };
  const forms = new FormService(db, authorization);
  const members = new MembershipService(db, authorization, forms);
  const events = new EventService(db, authorization);
  return {
    owner,
    organizationId,
    join,
    forms,
    members,
    // The same staff check as composition and the administration layout.
    account: new MemberAccountService(
      db,
      authorization.features,
      async (actor) =>
        Boolean(await authorization.optional(actor)) ||
        (await events.hasAccess(actor)),
    ),
    features: new FeatureService(db, authorization),
    submissions: new SubmissionService(db, authorization, members),
  };
}

const turn = (enabled: boolean, expectedVersion: number) => ({
  key: "member_portal",
  enabled,
  expectedVersion,
  confirmed: true,
});

it("C02 the member portal switch needs current administrator authority and is audited", async () => {
  const s = await club();
  const editor = await s.join("editor", "editor");
  const member = await s.join("member", "member");
  expect((await s.features.workspace(s.owner)).features).toContainEqual({
    key: "member_portal",
    enabled: true,
    version: 0,
  });
  expect((await authorization.features.installed()).member_portal).toBe(true);
  for (const actor of [editor, member])
    await expect(
      s.features.configure(actor, turn(false, 0)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  await expect(
    s.features.configure(s.owner, { ...turn(false, 0), confirmed: false }),
  ).rejects.toThrow();
  await expect(
    s.features.configure(
      { ...s.owner, authenticatedAt: new Date(0) },
      turn(false, 0),
    ),
  ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
  await s.features.configure(s.owner, turn(false, 0));
  await expect(s.features.configure(s.owner, turn(true, 0))).rejects.toThrow();
  expect((await authorization.features.installed()).member_portal).toBe(false);
  await s.features.configure(s.owner, turn(true, 1));
  const audit = await db
    .select({ action: schema.auditEntry.action })
    .from(schema.auditEntry)
    .where(eq(schema.auditEntry.organizationId, s.organizationId));
  expect(audit.map(({ action }) => action)).toEqual(
    expect.arrayContaining([
      "feature.member_portal.disabled",
      "feature.member_portal.enabled",
    ]),
  );
});

it("C02 with the member portal off the server refuses it, website forms keep working and nothing is lost", async () => {
  const s = await club();
  const person = await s.join("member", "member");
  const other = await s.join("other", "member");
  const helper = await s.join("event-helper", "member");
  const first = await s.account.workspace(person);
  await s.account.save(person, {
    expectedVersion: 0,
    profile: { ...first.profile, displayName: "Synthetic member" },
  });
  const contact = await s.forms.create(s.owner, { kind: "contact" });
  const published = await s.forms.publish(s.owner, contact.id, {
    expectedRevision: contact.draftRevision,
  });
  await s.submissions.submit(person, contact.id, {
    versionId: published.publishedVersionId,
    requestId: randomUUID(),
    answers: {
      name: "Synthetic member",
      email: person.email,
      message: "Private submitted text",
    },
  });
  // Event booking forms belong under Bookings, not the member's Forms list.
  const eventId = randomUUID();
  await db.insert(schema.clubEvent).values({
    id: eventId,
    organizationId: s.organizationId,
    title: "Synthetic event",
    startsAt: new Date(),
    timezone: "Europe/Luxembourg",
    createdBy: s.owner.userId,
  });
  const booking = randomUUID();
  const bookingVersion = randomUUID();
  await db.insert(schema.form).values({
    id: booking,
    organizationId: s.organizationId,
    eventId,
    kind: "registration",
    draft: starterDefinition("contact"),
  });
  await db.insert(schema.formVersion).values({
    id: bookingVersion,
    formId: booking,
    organizationId: s.organizationId,
    number: 1,
    definition: starterDefinition("contact"),
    createdBy: s.owner.userId,
  });
  await db.insert(schema.formSubmission).values({
    organizationId: s.organizationId,
    formId: booking,
    versionId: bookingVersion,
    requestId: randomUUID(),
    payloadHash: "0".repeat(64),
    answers: { private: "Booking answer" },
    submittedByUserId: person.userId,
  });
  await db.insert(schema.eventManager).values({
    eventId,
    organizationId: s.organizationId,
    userId: helper.userId,
    role: "editor",
  });
  expect((await s.account.responses(person)).total).toBe(1);
  expect((await s.account.workspace(person)).responses).toHaveLength(1);
  expect((await s.account.responses(other)).total).toBe(0);
  expect(JSON.stringify(await s.account.responses(person))).not.toContain(
    "Private submitted text",
  );
  const application = await s.forms.create(s.owner, { kind: "membership" });
  await s.forms.publish(s.owner, application.id, {
    expectedRevision: application.draftRevision,
  });
  expect(await s.members.applicationForm()).toMatchObject({
    id: application.id,
  });

  await s.features.configure(s.owner, turn(false, 0));
  const newcomer = await identity("newcomer");
  for (const refused of [
    () => s.account.workspace(person),
    () => s.account.responses(person),
    () =>
      s.account.save(person, { expectedVersion: 1, profile: first.profile }),
    () => s.members.apply(newcomer),
    () => s.members.applicationForm(),
  ])
    await expect(refused()).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
      status: 409,
    });
  // Account menus still name the person; staff checks are unchanged.
  expect(await s.account.displayName(person)).toBe("Synthetic member");
  // Club staff and event teams keep their own details in the admin account menu.
  for (const staff of [s.owner, helper]) {
    const own = await s.account.workspace(staff);
    await s.account.save(staff, {
      expectedVersion: own.version,
      profile: { ...own.profile, phone: "+352 000 000 001" },
    });
    expect((await s.account.workspace(staff)).profile.phone).toBe(
      "+352 000 000 001",
    );
    await expect(s.account.responses(staff)).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
    });
  }
  await expect(
    authorization.require(s.owner, "settings.manage"),
  ).resolves.toBeDefined();
  await expect(
    authorization.require(person, "settings.manage"),
  ).rejects.toMatchObject({ status: 403 });
  // A membership form published on the website keeps accepting applications.
  const applicant = await identity("applicant");
  const form = await s.forms.publicForm(application.id);
  const receipt = await s.submissions.submit(applicant, application.id, {
    versionId: form.versionId,
    requestId: randomUUID(),
    answers: { name: "Synthetic applicant", motivation: "Synthetic interest" },
  });
  expect(receipt.membershipStatus).toBe("pending");
  // Sign-in without the portal defaults to the website; staff are sent on from there.
  for (const next of [null, "/membership", "/unknown", "/membership?tab=forms"])
    expect(signInDestination(next, false)).toBe("/");
  const invitation = `/guest/${randomUUID()}/${randomUUID()}?returnTo=%2Fguest%3F`;
  for (const next of [
    "/registrations",
    "/registrations?bookingsPage=2&bookingsStatus=confirmed&bookingsSearch=a",
    "/guest",
    "/guest?invitationsPage=2",
    invitation,
    "/admin",
  ])
    expect(signInDestination(next, false)).toBe(next);
  expect(signInDestination("/registrations?", false)).toBe("/registrations");
  expect(signInDestination(null)).toBe("/membership");
  // Portal links leave the website; a malformed link never breaks the page.
  for (const href of [
    "/membership?tab=forms",
    "/sign-in",
    "/sign-in?next=%2Fmembership",
  ])
    expect(isMemberPortalHref(href)).toBe(true);
  for (const href of [
    "//[",
    "/sign-in?next=http://[",
    "/sign-in?next=/guest",
    "/events",
  ])
    expect(isMemberPortalHref(href)).toBe(false);

  await s.features.configure(s.owner, turn(true, 1));
  const restored = await s.account.workspace(person);
  expect(restored.profile.displayName).toBe("Synthetic member");
  expect(restored.version).toBe(1);
  expect((await s.account.responses(person)).total).toBe(1);
  expect(await s.members.own(applicant)).toMatchObject({ status: "pending" });
});
