import { createHash, randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { user } from "@schema/auth";
import { auditEntry, installation, membership } from "@schema/club";
import {
  openTestDatabases,
  truncateCascade,
  type TestDatabases,
} from "../support/database";
import { mediaUsage } from "@schema/media";
import { project } from "@schema/projects";
import {
  AuthorizationService,
  type TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { FeatureService } from "../../src/core/features/FeatureService";
import { InstallationService } from "../../src/core/installation/InstallationService";
import { DatabaseInstallationStore } from "../../src/core/installation/DatabaseInstallationStore";
import { MediaService } from "../../src/features/media/MediaService";
import { ProjectReader } from "../../src/features/projects/ProjectReader";
import { ProjectService } from "../../src/features/projects/ProjectService";
import {
  projectContentSchema,
  type ProjectDto,
} from "../../src/features/projects/project_schemas";
import type { Database } from "../../src/infrastructure/database/client";
import { LocalStorageDriver } from "../../src/infrastructure/storage/LocalStorageDriver";

let databases: TestDatabases;
let migrator: Database;
let db: Database;
let authorization: AuthorizationService;
let projects: ProjectService;
let reader: ProjectReader;
let media: MediaService;
const storageBase = path.resolve(".local/test-uploads");
const storageRoot = path.join(storageBase, `projects-${randomUUID()}`);
const content = {
  title: "Community garden",
  summary: "Volunteers grew a shared garden.",
};
const action = (row: ProjectDto) => ({
  expectedVersion: row.version,
  confirmed: true,
});


async function actor(label: string): Promise<TrustedActor> {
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
  const owner = await actor("project-owner");
  const claim = randomBytes(32).toString("hex");
  await migrator.insert(installation).values({
    id: 1,
    nominatedEmail: owner.email,
    claimHash: createHash("sha256").update(claim).digest("hex"),
    claimExpiresAt: new Date(Date.now() + 60_000),
  });
  await new InstallationService(new DatabaseInstallationStore(db)).complete(owner, {
    claim,
    name: "Synthetic Projects Club",
    tagline: "",
    description: "",
    locale: "en",
    timezone: "Europe/Luxembourg",
    accentColor: "#25636b",
  });
  return { owner, scope: await authorization.require(owner, "cms.edit") };
}

beforeAll(async () => {
  databases = await openTestDatabases();
  ({ db, migrator } = databases);
  authorization = new AuthorizationService(db);
  media = new MediaService(
    db,
    authorization,
    new LocalStorageDriver(storageRoot),
  );
  projects = new ProjectService(db, authorization, media);
  reader = new ProjectReader(db);
});

beforeEach(async () => {
  await truncateCascade(migrator);
});

afterAll(async () => {
  await databases?.close();
  if (
    path.dirname(storageRoot) !== storageBase ||
    !/^projects-[0-9a-f-]{36}$/u.test(path.basename(storageRoot))
  )
    throw new Error(
      "Refusing Projects fixture cleanup outside its disposable upload directory.",
    );
  await rm(storageRoot, { recursive: true, force: true });
});

describe("C03 Projects publication and current authority", () => {
  it("paginates all project drafts with exact totals, stable offsets and literal search", async () => {
    const { owner, scope } = await club();
    await db
      .insert(project)
      .values(
        Array.from({ length: 105 }, (_, index) => ({
          organizationId: scope.organizationId,
          slug: `project-${index}`,
          draft: projectContentSchema.parse({
            title: `Project ${String(index).padStart(3, "0")}`,
          }),
        })),
      );
    const result = await projects.query(owner, {
      page: 4,
      pageSize: 30,
      sort: "title",
    });
    expect(result).toMatchObject({
      total: 105,
      counts: { active: 105, draft: 105, published: 0 },
    });
    expect(result.items).toHaveLength(15);
    expect(
      (
        await projects.query(owner, { offset: 3, pageSize: 2, sort: "title" })
      ).items.map((row) => row.draft.title),
    ).toEqual(["Project 003", "Project 004"]);
    expect((await projects.query(owner, { search: "%" })).total).toBe(0);
  });

  it("keeps drafts private, generates stable distinct links and publishes only saved content", async () => {
    const { owner } = await club();
    let row = await projects.create(owner, content);
    const second = await projects.create(owner, content);
    expect(row.slug).toMatch(/^community-garden-/u);
    expect(second.slug).not.toBe(row.slug);
    expect(await reader.publicList()).toEqual([]);
    expect(await reader.publicBySlug(row.slug)).toBeNull();
    row = await projects.change(owner, row.id, "publish", action(row));
    expect(row.changed).toBe(false);
    const originalSlug = row.slug;
    row = await projects.change(owner, row.id, "save", {
      expectedVersion: row.version,
      content: {
        ...row.draft,
        title: "Private renamed draft",
        story: "Private working notes",
      },
    });
    expect(row.slug).toBe(originalSlug);
    const published = await reader.publicBySlug(row.slug);
    expect(published).toMatchObject({ title: content.title, story: "" });
    expect(Object.keys(published!)).not.toContain("draft");
    expect(JSON.stringify(published)).not.toContain("Private");
    expect(row.changed).toBe(true);
    row = await projects.change(owner, row.id, "publish", action(row));
    expect((await reader.publicBySlug(row.slug))?.title).toBe(
      "Private renamed draft",
    );
    expect(await projects.detail(owner, row.id)).toEqual(row);
  });

  it("rejects stale concurrent changes and records only committed mutations", async () => {
    const { owner } = await club();
    const row = await projects.create(owner, content);
    const results = await Promise.allSettled(
      ["First edit", "Second edit"].map((title) =>
        projects.change(owner, row.id, "save", {
          expectedVersion: row.version,
          content: { ...row.draft, title },
        }),
      ),
    );
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "PROJECT_CONFLICT" } });
    await expect(
      projects.change(owner, row.id, "publish", action(row)),
    ).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
    const entries = await db
      .select()
      .from(auditEntry)
      .where(eq(auditEntry.targetId, row.id));
    expect(entries.map((entry) => entry.action).sort()).toEqual([
      "project.created",
      "project.save",
    ]);
    expect((await projects.detail(owner, row.id)).version).toBe(2);
  });

  it("blocks nonstaff and suspended staff on every private operation", async () => {
    const { owner, scope } = await club();
    const row = await projects.create(owner, content);
    const member = await actor("project-member");
    await db.insert(membership).values({
      organizationId: scope.organizationId,
      userId: member.userId,
      role: "member",
      status: "approved",
    });
    await expect(
      projects
        .query(member, { status: "all", pageSize: 100 })
        .then((result) => result.items),
    ).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(projects.detail(member, row.id)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(projects.create(member, content)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    for (const operation of [
      "publish",
      "unpublish",
      "archive",
      "restore",
    ] as const)
      await expect(
        projects.change(member, row.id, operation, action(row)),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      projects.change(member, row.id, "save", {
        expectedVersion: row.version,
        content,
      }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db
      .update(membership)
      .set({ role: "editor", status: "suspended" })
      .where(eq(membership.userId, member.userId));
    await expect(projects.detail(member, row.id)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(projects.detail(owner, randomUUID())).rejects.toMatchObject({
      code: "PROJECT_NOT_FOUND",
    });
  });

  it("archives reversibly, restores into a private draft and requires deliberate publication", async () => {
    const { owner } = await club();
    let row = await projects.create(owner, content);
    row = await projects.change(owner, row.id, "publish", action(row));
    row = await projects.change(owner, row.id, "archive", action(row));
    expect(row.archived).toBe(true);
    expect(row.published).toBeNull();
    expect(await reader.publicList()).toEqual([]);
    await expect(
      projects.change(owner, row.id, "publish", action(row)),
    ).rejects.toMatchObject({ code: "PROJECT_ARCHIVED" });
    row = await projects.change(owner, row.id, "restore", action(row));
    expect(row.archived).toBe(false);
    expect(row.draft.title).toBe(content.title);
    expect(await reader.publicBySlug(row.slug)).toBeNull();
    row = await projects.change(owner, row.id, "publish", action(row));
    row = await projects.change(owner, row.id, "unpublish", action(row));
    expect(await reader.publicBySlug(row.slug)).toBeNull();
    expect(row.draft.title).toBe(content.title);
    await expect(
      projects.change(owner, row.id, "publish", {
        expectedVersion: row.version,
      }),
    ).rejects.toThrow();
  });

  it("enforces disabled availability for admin and public reads while retaining saved records", async () => {
    const { owner } = await club();
    let row = await projects.create(owner, content);
    row = await projects.change(owner, row.id, "publish", action(row));
    const features = new FeatureService(db, authorization);
    await features.configure(owner, {
      key: "projects",
      enabled: false,
      expectedVersion: 0,
      confirmed: true,
    });
    expect(await reader.publicList()).toEqual([]);
    expect(await reader.publicBySlug(row.slug)).toBeNull();
    await expect(
      projects
        .query(owner, { status: "all", pageSize: 100 })
        .then((result) => result.items),
    ).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
    });
    await expect(projects.detail(owner, row.id)).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
    });
    await expect(projects.create(owner, content)).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
    });
    await expect(
      projects.change(owner, row.id, "unpublish", action(row)),
    ).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
    await features.configure(owner, {
      key: "projects",
      enabled: true,
      expectedVersion: 1,
      confirmed: true,
    });
    expect((await reader.publicBySlug(row.slug))?.title).toBe(content.title);
    expect((await projects.detail(owner, row.id)).version).toBe(row.version);
  });

  it("validates boundaries and fails closed for malformed published imports", async () => {
    const { owner } = await club();
    for (const invalid of [
      { title: "" },
      { title: "x".repeat(161) },
      { endDate: "2026-02-30" },
      { startDate: "2026-10-20", endDate: "2026-10-19" },
      { linkUrl: "javascript:alert(1)", linkLabel: "Join" },
      { linkUrl: "https://user:secret@example.test", linkLabel: "Join" },
      { organizationId: randomUUID() },
    ])
      expect(
        projectContentSchema.safeParse({ ...content, ...invalid }).success,
      ).toBe(false);
    const empty = await projects.create(owner, { title: "Unfinished project" });
    await expect(
      projects.change(owner, empty.id, "publish", action(empty)),
    ).rejects.toMatchObject({ code: "PROJECT_SUMMARY_REQUIRED" });
    let row = await projects.create(owner, content);
    row = await projects.change(owner, row.id, "publish", action(row));
    await migrator
      .update(project)
      .set({ published: { title: "bad", privateField: "secret" } })
      .where(eq(project.id, row.id));
    expect(await reader.publicList()).toEqual([]);
    expect(await reader.publicBySlug(row.slug)).toBeNull();
    await expect(
      db
        .update(project)
        .set({ archived: true, published: content })
        .where(eq(project.id, row.id)),
    ).rejects.toThrow();
  });
});

describe("C04 Projects cover images", () => {
  it("validates owned media, keeps private covers private and retains draft and published references", async () => {
    const { owner } = await club();
    await expect(
      projects.create(owner, { ...content, coverImageId: randomUUID() }),
    ).rejects.toMatchObject({ code: "MEDIA_SCOPE_INVALID" });
    const bytes = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#25636b" },
    })
      .png()
      .toBuffer();
    const image = await media.upload(owner, {
      filename: "synthetic-project.png",
      bytes,
      title: "Synthetic garden",
    });
    let row = await projects.create(owner, {
      ...content,
      coverImageId: image.id,
    });
    await expect(
      projects.change(owner, row.id, "publish", action(row)),
    ).rejects.toMatchObject({ code: "MEDIA_NOT_PUBLIC" });
    expect((await projects.detail(owner, row.id)).version).toBe(row.version);
    expect(await reader.publicList()).toEqual([]);
    await expect(media.delete(owner, image.id)).rejects.toMatchObject({
      code: "MEDIA_REFERENCED",
    });
    const imageValues = {
      id: image.id,
      title: image.title,
      alt: "Volunteers tending a raised garden bed.",
      caption: image.caption,
      tags: image.tags,
      collection: image.collection,
    };
    await media.update(owner, { ...imageValues, visibility: "public" });
    row = await projects.change(owner, row.id, "publish", action(row));
    const publicProject = await reader.publicBySlug(row.slug);
    expect(publicProject?.coverAlt).toBe(imageValues.alt);
    expect(Object.keys(publicProject!).sort()).toEqual(
      [
        ...Object.keys(row.published!).filter((key) => key !== "detailPageId"),
        "id",
        "slug",
        "coverAlt",
      ].sort(),
    );
    expect(JSON.stringify(publicProject)).not.toContain(image.originalName);
    expect(JSON.stringify(publicProject)).not.toContain(imageValues.title);
    row = await projects.change(owner, row.id, "save", {
      expectedVersion: row.version,
      content: { ...row.draft, coverImageId: null },
    });
    await expect(
      media.update(owner, { ...imageValues, visibility: "private" }),
    ).rejects.toMatchObject({ code: "MEDIA_PUBLISHED_REFERENCE" });
    expect((await reader.publicBySlug(row.slug))?.coverImageId).toBe(image.id);
    row = await projects.change(owner, row.id, "unpublish", action(row));
    await media.update(owner, { ...imageValues, visibility: "private" });
    const retained = await db
      .select()
      .from(mediaUsage)
      .where(eq(mediaUsage.assetId, image.id));
    expect(retained).toEqual([]);
    await media.delete(owner, image.id);
    expect(row.draft.coverImageId).toBeNull();
  });
});
