import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { membership } from "@schema/club";
import { formWebhook, formWebhookDelivery } from "@schema/form-webhooks";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import type { FormWebhookRunner } from "../../src/features/forms/FormWebhookRunner";
import type { FormWebhookService } from "../../src/features/forms/FormWebhookService";
import type { SubmissionService } from "../../src/features/forms/SubmissionService";
import type { PublicFormDto } from "../../src/features/forms/form_types";
import type { Database } from "../../src/infrastructure/database/client";
import { isUniqueViolation } from "../support/database";

type Context = {
  db: Database;
  hooks: FormWebhookService;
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
}
