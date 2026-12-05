import { insertReturning } from "@engine";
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
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { MemberAccountService } from "../../src/features/members/MemberAccountService";
import { MembershipService } from "../../src/features/members/MembershipService";
import { DomainService } from "../../src/core/organization/DomainService";
import { OrganizationService } from "../../src/core/organization/OrganizationService";
import { SignInPolicy } from "../../src/core/auth/SignInPolicy";
import { FormService } from "../../src/features/forms/FormService";
import { SubmissionService } from "../../src/features/forms/SubmissionService";
import { InboxService } from "../../src/features/forms/InboxService";
import {
  formDefinitionSchema,
  starterDefinition,
} from "../../src/features/forms/form_schemas";
import { validateAnswers } from "../../src/features/forms/form_answers";
import { visibleFields } from "../../src/features/forms/ui/public-fields";
import { permittedBrowserOrigin } from "../../src/core/origin-policy";
import { publicMetadata } from "../../src/features/cms/public_metadata";
import { defaultSiteSettings } from "../../src/features/cms/cms_schemas";
import { defaultSiteSeo } from "../../src/features/cms/site_seo";
import { selectProfiles } from "../../src/features/partners/collection_selection";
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
async function installed() {
  const owner = await identity("owner");
  const claim = randomBytes(32).toString("hex");
  await migrator.insert(schema.installation).values({
    id: 1,
    nominatedEmail: owner.email,
    claimHash: createHash("sha256").update(claim).digest("hex"),
    claimExpiresAt: new Date(Date.now() + 60000),
  });
  await new InstallationService(new DatabaseInstallationStore(db)).complete(owner, {
    claim,
    name: "Synthetic Experience Club",
    tagline: "",
    description: "",
    locale: "en",
    timezone: "Europe/Luxembourg",
    accentColor: "#25636b",
  });
  const scope = await authorization.require(owner, "settings.manage");
  return { owner, scope };
}

it("C02 keeps self profiles and signed-in response history private without granting staff access", async () => {
  const { owner, scope } = await installed();
  const person = await identity("member");
  const other = await identity("other");
  await db.insert(schema.membership).values({
    organizationId: scope.organizationId,
    userId: person.userId,
    status: "approved",
    role: "member",
  });
  const account = new MemberAccountService(db);
  const first = await account.workspace(person);
  const saved = await account.save(person, {
    expectedVersion: 0,
    profile: {
      ...first.profile,
      displayName: "Synthetic member",
      interests: "Community gardening",
    },
  });
  expect(saved.version).toBe(1);
  expect((await account.workspace(other)).profile.interests).toBe("");
  await expect(
    account.save(person, { expectedVersion: 0, profile: first.profile }),
  ).rejects.toMatchObject({ code: "PROFILE_CHANGED" });
  await expect(
    account.save(person, {
      expectedVersion: 1,
      userId: other.userId,
      profile: first.profile,
    }),
  ).rejects.toThrow();
  await expect(
    account.workspace({ ...person, emailVerified: false }),
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    authorization.require(person, "settings.manage"),
  ).rejects.toMatchObject({ status: 403 });
  const forms = new FormService(db, authorization);
  const members = new MembershipService(db, authorization, forms);
  const submissions = new SubmissionService(db, authorization, members);
  const draft = await forms.create(owner, { kind: "contact" });
  const published = await forms.publish(owner, draft.id, {
    expectedRevision: draft.draftRevision,
  });
  const answers = {
    name: "Synthetic visitor",
    email: person.email,
    message: "Private submitted text",
  };
  await submissions.submit(person, draft.id, {
    versionId: published.publishedVersionId,
    requestId: randomUUID(),
    answers,
  });
  await submissions.submit(null, draft.id, {
    versionId: published.publishedVersionId,
    requestId: randomUUID(),
    answers,
  });
  expect((await account.workspace(person)).responses).toHaveLength(1);
  expect((await account.workspace(other)).responses).toHaveLength(0);
  expect(JSON.stringify(await account.workspace(person))).not.toContain(
    "Private submitted text",
  );
  await db
    .insert(schema.formSubmission)
    .values(
      Array.from({ length: 55 }, () => ({
        organizationId: scope.organizationId,
        formId: draft.id,
        versionId: published.publishedVersionId!,
        requestId: randomUUID(),
        payloadHash: "0".repeat(64),
        answers: { private: "Never project this answer" },
        submittedByUserId: person.userId,
      })),
    );
  const history = await account.responses(person, { page: 2, pageSize: 30 });
  expect(history).toMatchObject({ total: 56, page: 2 });
  expect(history.items).toHaveLength(26);
  expect(JSON.stringify(history)).not.toContain("Never project this answer");
  expect((await account.responses(other)).total).toBe(0);
  const inbox = await new InboxService(db, authorization).list(owner, {
    formId: draft.id,
    kind: "contact",
  });
  expect(inbox.total).toBe(57);
  expect(inbox.counts.new).toBe(57);
  expect(
    (
      await new InboxService(db, authorization).list(owner, {
        kind: "membership",
      })
    ).total,
  ).toBe(0);
  await expect(
    new InboxService(db, authorization).list(person),
  ).rejects.toMatchObject({ status: 403 });
});

it("C02 permits routine settings with an older session and keeps security changes recent and owner-only", async () => {
  const { owner } = await installed();
  const organization = new OrganizationService(db, authorization, {
    enabled: async () => true,
    accepts: async () => true,
  });
  const current = await organization.settings(owner);
  const older = {
    ...owner,
    authenticatedAt: new Date(Date.now() - 13 * 3600000),
  };
  expect(
    (
      await organization.update(older, {
        ...current,
        tagline: "Updated normally",
      })
    ).tagline,
  ).toBe("Updated normally");
  await expect(
    organization.update(older, { ...current, staffAuthPolicy: "google" }),
  ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
  expect(
    permittedBrowserOrigin(
      "https://club.example.org",
      "https://club.example.org",
    ),
  ).toBe(true);
  for (const value of [
    null,
    "null",
    "*",
    "https://club.example.org.attacker.test",
    "http://club.example.org",
    "https://club.example.org/",
  ])
    expect(permittedBrowserOrigin(value, "https://club.example.org")).toBe(
      false,
    );
});

it("C02 lets only the owner change the re-confirmation window, with a recent sign-in, audited and read back on the server", async () => {
  const { owner, scope } = await installed();
  const organization = new OrganizationService(db, authorization, {
    enabled: async () => true,
    accepts: async () => true,
  });
  const policy = new SignInPolicy(db);
  const current = await organization.settings(owner);
  // New and existing clubs keep 12 hours.
  expect(current.recentSignInHours).toBe(12);
  expect((await policy.sessionRules("email-otp")).recentSignInHours).toBe(12);
  const windowAudits = async () =>
    (
      await db
        .select({ action: schema.auditEntry.action })
        .from(schema.auditEntry)
        .where(eq(schema.auditEntry.organizationId, scope.organizationId))
    )
      .map((row) => row.action)
      .filter((action) => action.startsWith("organization.recent_sign_in"));

  const administrator = await identity("administrator");
  await db.insert(schema.membership).values({
    organizationId: scope.organizationId,
    userId: administrator.userId,
    status: "approved",
    role: "administrator",
  });
  await expect(
    organization.update(administrator, { ...current, recentSignInHours: 168 }),
  ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  const older = {
    ...owner,
    authenticatedAt: new Date(Date.now() - 13 * 3600000),
  };
  await expect(
    organization.update(older, { ...current, recentSignInHours: 24 }),
  ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
  await expect(
    organization.update(
      { ...owner, sessionContextChanged: true },
      { ...current, recentSignInHours: 24 },
    ),
  ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
  for (const invalid of [1, 2, 48, 720, -1, "0", "24", null])
    await expect(
      organization.update(owner, { ...current, recentSignInHours: invalid }),
    ).rejects.toThrow();
  expect(await windowAudits()).toEqual([]);
  expect((await organization.settings(owner)).recentSignInHours).toBe(12);

  for (const hours of [24, 0, 168, 12] as const) {
    expect(
      (
        await organization.update(owner, {
          ...current,
          recentSignInHours: hours,
        })
      ).recentSignInHours,
    ).toBe(hours);
    const rules = await policy.sessionRules("email-otp");
    expect(rules).toEqual({ accepted: true, recentSignInHours: hours });
    // The server-built actor carries the saved window, and it is enforced.
    const signedIn = (age: number) => ({
      ...owner,
      recentSignInHours: rules.recentSignInHours,
      authenticatedAt: new Date(Date.now() - age),
    });
    if (hours === 0) {
      // Never: an old sign-in is accepted, a different browser still asks.
      expect(() =>
        authorization.requireRecent(signedIn(30 * 24 * 3600000)),
      ).not.toThrow();
      expect(() =>
        authorization.requireRecent({
          ...signedIn(0),
          sessionContextChanged: true,
        }),
      ).toThrow(expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }));
      continue;
    }
    expect(() =>
      authorization.requireRecent(signedIn(hours * 3600000 - 60000)),
    ).not.toThrow();
    expect(() =>
      authorization.requireRecent(signedIn(hours * 3600000 + 60000)),
    ).toThrow(expect.objectContaining({ code: "RECENT_AUTH_REQUIRED" }));
  }
  expect(await windowAudits()).toHaveLength(4);
  expect(await windowAudits()).toEqual(
    expect.arrayContaining([
      "organization.recent_sign_in_window_24h",
      "organization.recent_sign_in_window_never",
      "organization.recent_sign_in_window_168h",
      "organization.recent_sign_in_window_12h",
    ]),
  );
  // Omitting the window (an older client) keeps the saved choice and is not a change.
  await organization.update(owner, { ...current, recentSignInHours: 24 });
  const withoutWindow: Partial<typeof current> = { ...current };
  delete withoutWindow.recentSignInHours;
  expect(
    (await organization.update(older, { ...withoutWindow, tagline: "Routine" }))
      .recentSignInHours,
  ).toBe(24);
  expect(await windowAudits()).toHaveLength(5);
  // An administrator may still save routine details without touching the window.
  expect(
    (
      await organization.update(administrator, {
        ...withoutWindow,
        tagline: "Administrator edit",
      })
    ).recentSignInHours,
  ).toBe(24);
});

it("C02 verifies exact domain ownership without activating origins and enforces owner scope", async () => {
  const { owner, scope } = await installed();
  const outsider = await identity("outsider");
  let record = "";
  let lookups = 0;
  const domains = new DomainService(
    db,
    authorization,
    "http://127.0.0.1:4100",
    async (name) => {
      lookups++;
      expect(name).toBe("_rotapress.club.example.org");
      return [[record]];
    },
  );
  await expect(
    domains.add(outsider, { hostname: "club.example.org" }),
  ).rejects.toMatchObject({ status: 403 });
  for (const hostname of [
    "127.0.0.1",
    "localhost",
    "*.example.org",
    "https://example.org",
    "user@example.org",
    "club.example.org:443",
    "x.internal",
  ])
    await expect(domains.add(owner, { hostname })).rejects.toThrow();
  expect(lookups).toBe(0);
  const setup = await domains.add(owner, { hostname: "club.example.org" });
  expect(setup.items[0].verifiedAt).toBeNull();
  expect(setup.items[0].active).toBe(false);
  record = setup.items[0].recordValue;
  const verified = await domains.change(owner, {
    id: setup.items[0].id,
    operation: "verify",
  });
  expect(verified.items[0].verifiedAt).not.toBeNull();
  expect(verified.origin).toBe("http://127.0.0.1:4100");
  expect(verified.items[0].active).toBe(false);
  await expect(
    domains.change(owner, { id: setup.items[0].id, operation: "verify" }),
  ).rejects.toMatchObject({ status: 429 });
  expect(lookups).toBe(1);
  // Domain changes need a recent sign-in; an outsider is still refused first.
  const stale = { ...owner, authenticatedAt: new Date(Date.now() - 13 * 3600000) };
  await expect(
    domains.add(stale, { hostname: "stale.example.org" }),
  ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
  await expect(
    domains.change(stale, { id: setup.items[0].id, operation: "remove" }),
  ).rejects.toMatchObject({ code: "RECENT_AUTH_REQUIRED" });
  await expect(
    domains.add({ ...outsider, authenticatedAt: stale.authenticatedAt }, {
      hostname: "stale.example.org",
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect((await domains.workspace(owner)).items).toHaveLength(1);
  await expect(
    domains.change(outsider, { id: setup.items[0].id, operation: "remove" }),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    (
      await domains.change(owner, {
        id: setup.items[0].id,
        operation: "remove",
      })
    ).items,
  ).toHaveLength(0);
  const failed = await domains.add(owner, { hostname: "club.example.org" });
  record = "wrong-proof";
  // Checking DNS again needs no recent sign-in, unlike adding or removing.
  await expect(
    domains.change(stale, { id: failed.items[0].id, operation: "verify" }),
  ).rejects.toMatchObject({ code: "DNS_NOT_VERIFIED" });
  expect((await domains.workspace(owner)).items[0].verifiedAt).toBeNull();
  const [event] = await insertReturning(db, schema.clubEvent, {
      organizationId: scope.organizationId,
      title: "Synthetic event domain",
      slug: "synthetic-event-domain",
      startsAt: new Date("2030-06-12T14:00:00Z"),
      timezone: "Europe/Luxembourg",
      createdBy: owner.userId,
    });
  await expect(
    domains.add(owner, {
      hostname: "night.example.org",
      eventId: randomUUID(),
    }),
  ).rejects.toMatchObject({ status: 404 });
  const eventSetup = await domains.add(owner, {
    hostname: "night.example.org",
    eventId: event.id,
  });
  expect(
    eventSetup.items.find((item) => item.hostname === "night.example.org"),
  ).toMatchObject({
    eventId: event.id,
    eventTitle: event.title,
    active: false,
    verifiedAt: null,
    destinationUrl:
      "http://127.0.0.1:4100/events/synthetic-event-domain/en/website",
  });
  await expect(
    domains.add(owner, {
      hostname: "other.example.org",
      eventId: event.id,
      organizationId: randomUUID(),
    }),
  ).rejects.toThrow();
  await expect(
    db.insert(schema.siteDomain).values({
      organizationId: scope.organizationId,
      hostname: "constraint.example.org",
      eventId: randomUUID(),
      challenge: "synthetic-proof",
    }),
  ).rejects.toThrow();
});

it("C05 keeps compound visibility, conditional requirements and hidden-answer validation consistent", () => {
  const base = starterDefinition("contact");
  const field = base.fields[0];
  const definition = formDefinitionSchema.parse({
    ...base,
    fields: [
      {
        ...field,
        id: "interest",
        type: "choice",
        options: ["Volunteer", "Visit"],
      },
      { ...field, id: "available", type: "checkbox", required: false },
      {
        ...field,
        id: "skills",
        required: false,
        visibility: {
          mode: "all",
          rules: [
            { fieldId: "interest", operator: "equals", value: "Volunteer" },
            { fieldId: "available", operator: "equals", value: true },
          ],
        },
        validation: { minLength: 3, maxLength: 20 },
      },
      {
        ...field,
        id: "hours",
        type: "number",
        required: false,
        requiredWhen: {
          mode: "any",
          rules: [{ fieldId: "skills", operator: "contains", value: "garden" }],
        },
        validation: { minimum: 1, maximum: 10 },
      },
      {
        ...field,
        id: "followup",
        required: false,
        visibility: {
          mode: "all",
          rules: [{ fieldId: "skills", operator: "not_answered" }],
        },
      },
    ],
  });
  const visible = {
    interest: "Volunteer",
    available: true,
    skills: "Gardening",
    hours: "3",
  };
  expect(validateAnswers(definition, visible)).toEqual(visible);
  expect(
    visibleFields(definition.fields, {
      interest: "Visit",
      available: false,
      skills: "hidden stale value",
    }).map((item) => item.id),
  ).toEqual(["interest", "available", "hours"]);
  expect(() =>
    validateAnswers(definition, {
      interest: "Visit",
      available: false,
      skills: "hidden",
    }),
  ).toThrow();
  expect(() =>
    validateAnswers(definition, { ...visible, hours: "" }),
  ).toThrow();
  expect(() =>
    validateAnswers(definition, { ...visible, hours: "11" }),
  ).toThrow();
  expect(() =>
    validateAnswers(definition, { ...visible, skills: "x" }),
  ).toThrow();
  expect(
    formDefinitionSchema.safeParse({
      ...definition,
      fields: [...definition.fields].reverse(),
    }).success,
  ).toBe(false);
});

it("C03 applies published SEO defaults and filters directory categories without changing explicit selections", () => {
  const site = {
    ...defaultSiteSettings,
    navigation: [],
    header: null,
    footer: null,
    seo: {
      ...defaultSiteSeo,
      title: "Club default",
      description: "Published summary",
      indexable: false,
      socialImageId: randomUUID(),
    },
  };
  const metadata = publicMetadata({
    title: "Page title",
    description: "",
    canonical: "https://club.example.org/about",
    origin: "https://club.example.org",
    site,
  });
  expect(metadata.title).toBe("Page title");
  expect(metadata.description).toBe("Published summary");
  expect(metadata.robots).toMatchObject({ index: false });
  const profiles = [
    {
      id: randomUUID(),
      name: "Team",
      category: "team" as const,
      role: "Chair",
      description: "",
      website: "",
      logoId: null,
    },
    {
      id: randomUUID(),
      name: "Sponsor",
      category: "sponsor" as const,
      description: "",
      website: "",
      logoId: null,
    },
  ];
  expect(
    selectProfiles(
      { selectionMode: "category", category: "team", partnerIds: [] },
      profiles,
    ),
  ).toEqual([profiles[0]]);
  expect(
    selectProfiles(
      {
        selectionMode: "selected",
        category: "team",
        partnerIds: [profiles[1].id],
      },
      profiles,
    ),
  ).toEqual([profiles[1]]);
});
