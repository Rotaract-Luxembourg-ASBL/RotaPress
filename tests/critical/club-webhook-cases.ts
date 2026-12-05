import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { membership } from "@schema/club";
import { formWebhook, formWebhookDelivery } from "@schema/form-webhooks";
import {
  DomainError,
  type AuthorizationService,
  type TrustedActor,
} from "../../src/core/authorization/AuthorizationService";
import { FormWebhookRunner } from "../../src/features/forms/FormWebhookRunner";
import { FormWebhookService } from "../../src/features/forms/FormWebhookService";
import type { CredentialCipher } from "../../src/infrastructure/security/CredentialCipher";
import type { SubmissionService } from "../../src/features/forms/SubmissionService";
import type { PublicFormDto } from "../../src/features/forms/form_types";
import type { Database } from "../../src/infrastructure/database/client";
import { isUniqueViolation } from "../support/database";

type Context = {
  db: Database;
  hooks: FormWebhookService;
  authorization: AuthorizationService;
  cipher: CredentialCipher;
  submissions: SubmissionService;
  club: () => Promise<{
    owner: TrustedActor;
    scope: { organizationId: string };
  }>;
  actor: (label: string) => Promise<TrustedActor>;
  contact: (owner: TrustedActor) => Promise<PublicFormDto>;
  answers: Record<string, string>;
  endpoint: string;
  runner: () => FormWebhookRunner;
  received: () => { body: string }[];
};

/** The club's one webhook for every form, beside each form's own. */
export function registerClubWebhookCases(context: () => Context) {
  it("lets owners set one club webhook that hears about every form without widening a form's own webhook", async () => {
    const { db, hooks, submissions, club, actor, contact, answers, endpoint } =
      context();
    const { owner, scope } = await club();
    const editor = await actor("club-hook-editor");
    await db.insert(membership).values({
      organizationId: scope.organizationId,
      userId: editor.userId,
      role: "editor",
      status: "approved",
    });
    const secret = () => randomBytes(32).toString("hex");
    for (const denied of [
      () => hooks.settings(editor, null),
      () =>
        hooks.save(editor, null, {
          expectedRevision: 0,
          endpoint,
          enabled: true,
          secret: secret(),
        }),
    ])
      await expect(denied()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(await hooks.settings(owner, null)).toMatchObject({
      configured: false,
      enabled: false,
      deliveries: [],
    });

    const own = await contact(owner);
    const other = await contact(owner);
    await hooks.save(owner, own.id, {
      expectedRevision: 0,
      endpoint,
      enabled: true,
      secret: secret(),
    });
    let clubHook = await hooks.save(owner, null, {
      expectedRevision: 0,
      endpoint,
      enabled: true,
      statusEvents: true,
      secret: secret(),
    });
    expect(clubHook).toMatchObject({ configured: true, revision: 1 });
    // There is one club webhook: a second first save is refused, as is a second row.
    await expect(
      hooks.save(owner, null, {
        expectedRevision: 0,
        endpoint,
        enabled: true,
        secret: secret(),
      }),
    ).rejects.toMatchObject({ code: "WEBHOOK_CHANGED" });
    const stored = await db.select().from(formWebhook);
    const clubRow = stored.find((row) => row.formId === null)!;
    const ownRow = stored.find((row) => row.formId === own.id)!;
    await expect(
      db.insert(formWebhook).values({
        organizationId: scope.organizationId,
        formId: null,
        endpoint,
        secret: clubRow.secret,
      }),
    ).rejects.toSatisfy(isUniqueViolation);

    const submit = (form: PublicFormDto) =>
      submissions.submit(null, form.id, {
        versionId: form.versionId,
        requestId: randomUUID(),
        answers,
      });
    const first = await submit(own);
    const second = await submit(other);
    const queued = await db.select().from(formWebhookDelivery);
    expect(
      queued
        .map((job) => [job.webhookId === clubRow.id, job.submissionId])
        .sort(),
    ).toEqual(
      [
        [false, first.id],
        [true, first.id],
        [true, second.id],
      ].sort(),
    );
    // A form's own panel lists its own notices; the club's lists every form.
    expect(
      (await hooks.settings(owner, own.id)).deliveries.map(
        (job) => job.submissionId,
      ),
    ).toEqual([first.id]);
    expect(
      (await hooks.settings(owner, null)).deliveries
        .map((job) => [job.formId, job.submissionId])
        .sort(),
    ).toEqual(
      [
        [own.id, first.id],
        [other.id, second.id],
      ].sort(),
    );

    // A form's own webhook is never used for another form's response.
    await db.insert(formWebhookDelivery).values({
      organizationId: scope.organizationId,
      formId: other.id,
      submissionId: second.id,
      webhookId: ownRow.id,
      revision: ownRow.revision,
    });
    expect(await context().runner().runBatch()).toMatchObject({ sent: 3 });
    const bodies = context()
      .received()
      .map((item) => JSON.parse(item.body) as { data: { formId: string } });
    expect(bodies.map((body) => body.data.formId).sort()).toEqual(
      [own.id, own.id, other.id].sort(),
    );
    const [stray] = await db
      .select()
      .from(formWebhookDelivery)
      .where(eq(formWebhookDelivery.webhookId, ownRow.id))
      .then((rows) => rows.filter((row) => row.formId === other.id));
    expect(stray).toMatchObject({
      status: "cancelled",
      lastErrorCode: "DELIVERY_NO_LONGER_AUTHORIZED",
    });

    // Only the club webhook asked for status changes; pausing it stops its queue.
    const detail = await submissions.detail(owner, second.id);
    await submissions.updateStatus(owner, second.id, {
      status: "closed",
      expectedVersion: detail.version,
    });
    const pending = (await db.select().from(formWebhookDelivery)).filter(
      (job) => job.status === "pending",
    );
    expect(pending.map((job) => [job.webhookId, job.responseStatus])).toEqual([
      [clubRow.id, "closed"],
    ]);
    clubHook = await hooks.save(owner, null, {
      expectedRevision: clubHook.revision,
      endpoint,
      enabled: false,
    });
    expect(clubHook.statusEvents).toBe(true);
    expect(await context().runner().runBatch()).toMatchObject({ sent: 0 });
    await submit(other);
    expect(
      (await db.select().from(formWebhookDelivery)).filter(
        (job) => job.status === "pending",
      ),
    ).toHaveLength(0);
  });

  it("guards the club webhook and each form's webhook by both permissions and a recent sign-in", async () => {
    const { db, hooks, authorization, cipher, club, contact, endpoint } =
      context();
    const { owner } = await club();
    const settings = {
      expectedRevision: 0,
      endpoint,
      enabled: true,
      secret: randomBytes(32).toString("hex"),
    };
    // Someone who may change form settings but not connected apps is refused:
    // the club webhook also hears about event forms.
    const withoutConnectedApps = Object.create(authorization, {
      require: {
        value: (actor: TrustedActor, capability: string, executor?: never) => {
          if (capability === "integrations.manage")
            throw new DomainError(
              "ACCESS_DENIED",
              "Your current membership does not permit this operation.",
            );
          return authorization.require(actor, capability as never, executor);
        },
      },
    }) as AuthorizationService;
    const limited = new FormWebhookService(
      db,
      withoutConnectedApps,
      cipher,
      true,
    );
    await expect(limited.settings(owner, null)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(limited.save(owner, null, settings)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    // An old session must sign in again before pointing every form somewhere.
    const stale = {
      ...owner,
      authenticatedAt: new Date(Date.now() - 13 * 60 * 60_000),
    };
    await expect(hooks.save(stale, null, settings)).rejects.toMatchObject({
      code: "RECENT_AUTH_REQUIRED",
    });
    // A form's own webhook sends its answers outside too.
    const form = await contact(owner);
    await expect(hooks.save(stale, form.id, settings)).rejects.toMatchObject({
      code: "RECENT_AUTH_REQUIRED",
    });
    expect(await db.select().from(formWebhook)).toHaveLength(0);
    expect(await hooks.save(owner, null, settings)).toMatchObject({
      configured: true,
      paused: false,
    });
  });

  it("keeps a club address that stopped answering from holding back other webhooks, then pauses it", async () => {
    const { db, hooks, submissions, cipher, club, contact, answers, endpoint } =
      context();
    const { owner } = await club();
    const form = await contact(owner);
    const dead = "https://gone.example.org/hook";
    const secret = () => randomBytes(32).toString("hex");
    await hooks.save(owner, form.id, {
      expectedRevision: 0,
      endpoint,
      enabled: true,
      secret: secret(),
    });
    let clubHook = await hooks.save(owner, null, {
      expectedRevision: 0,
      endpoint: dead,
      enabled: true,
      secret: secret(),
    });
    const calls: string[] = [];
    const runner = new FormWebhookRunner(
      db,
      cipher,
      {
        enabled: true,
        async send(target) {
          calls.push(target);
          if (target === dead) throw new Error("SYNTHETIC_ENDPOINT_GONE");
        },
      },
      "http://127.0.0.1:3000",
    );
    const respond = () =>
      submissions.submit(null, form.id, {
        versionId: form.versionId,
        requestId: randomUUID(),
        answers,
      });
    for (let index = 0; index < 4; index++) await respond();

    // Each webhook takes at most two turns of a run, so the form's own notices
    // all go out within two runs whatever the dead address does.
    expect(await runner.runBatch()).toMatchObject({ processed: 4, sent: 2 });
    expect(await runner.runBatch()).toMatchObject({ sent: 2 });
    expect(calls.filter((target) => target === endpoint)).toHaveLength(4);
    expect(
      (await hooks.settings(owner, form.id)).deliveries.every(
        (job) => job.status === "sent",
      ),
    ).toBe(true);
    expect(await hooks.settings(owner, null)).toMatchObject({ paused: false });

    // Three notices that used up their attempts pause the address: it is no
    // longer tried, the form's own webhook carries on, and the panel says so.
    const [clubRow] = (await db.select().from(formWebhook)).filter(
      (row) => row.formId === null,
    );
    await db
      .update(formWebhookDelivery)
      .set({
        status: "failed",
        attempts: 5,
        leaseToken: null,
        leaseExpiresAt: null,
      })
      .where(eq(formWebhookDelivery.webhookId, clubRow.id));
    expect(await hooks.settings(owner, null)).toMatchObject({ paused: true });
    expect(await hooks.settings(owner, form.id)).toMatchObject({
      paused: false,
    });
    calls.length = 0;
    await respond();
    expect(await runner.runBatch()).toMatchObject({ processed: 1, sent: 1 });
    expect(calls).toEqual([endpoint]);

    // Saving the settings cancels what failed and starts again.
    clubHook = await hooks.save(owner, null, {
      expectedRevision: clubHook.revision,
      endpoint: dead,
      enabled: true,
    });
    expect(clubHook.paused).toBe(false);
  });
}
