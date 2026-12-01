import { randomBytes, randomUUID } from "node:crypto";
import { asc } from "drizzle-orm";
import { expect, it } from "vitest";
import { formWebhookDelivery } from "@schema/form-webhooks";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import type { FormWebhookRunner } from "../../src/features/forms/FormWebhookRunner";
import type { FormWebhookService } from "../../src/features/forms/FormWebhookService";
import type { SubmissionService } from "../../src/features/forms/SubmissionService";
import type { PublicFormDto } from "../../src/features/forms/form_types";
import type { Database } from "../../src/infrastructure/database/client";

type Context = {
  db: Database;
  hooks: FormWebhookService;
  submissions: SubmissionService;
  club: () => Promise<{ owner: TrustedActor }>;
  contact: (owner: TrustedActor) => Promise<PublicFormDto>;
  answers: Record<string, string>;
  endpoint: string;
  runner: () => FormWebhookRunner;
  received: () => { body: string }[];
};

/** Status-change notices: opt-in, once per change, and never the answers. */
export function registerWebhookEventCases(context: () => Context) {
  it("tells a webhook about a response's status changes only when asked, once per change", async () => {
    const { db, hooks, submissions, club, contact, answers, endpoint } =
      context();
    const { owner } = await club();
    const published = await contact(owner);
    let settings = await hooks.save(owner, published.id, {
      expectedRevision: 0,
      endpoint,
      enabled: true,
      secret: randomBytes(32).toString("hex"),
    });
    expect(settings.statusEvents).toBe(false);
    const receipt = await submissions.submit(null, published.id, {
      versionId: published.versionId,
      requestId: randomUUID(),
      answers,
    });
    let detail = await submissions.detail(owner, receipt.id);
    const change = async (status: "new" | "reviewing" | "closed") => {
      detail = await submissions.updateStatus(owner, receipt.id, {
        status,
        expectedVersion: detail.version,
      });
    };
    const jobs = () =>
      db
        .select()
        .from(formWebhookDelivery)
        .orderBy(asc(formWebhookDelivery.sequence));

    // Off by default: an existing integration keeps hearing about arrivals only.
    await change("reviewing");
    expect(await jobs()).toHaveLength(1);

    settings = await hooks.save(owner, published.id, {
      expectedRevision: settings.revision,
      endpoint,
      enabled: true,
      statusEvents: true,
    });
    // A client that leaves the choice out keeps it.
    settings = await hooks.save(owner, published.id, {
      expectedRevision: settings.revision,
      endpoint,
      enabled: true,
    });
    expect(settings.statusEvents).toBe(true);

    // Saving the same status again is not a change.
    await change("reviewing");
    expect(await jobs()).toHaveLength(1);
    await change("closed");
    const queued = await jobs();
    expect(
      queued.map((job) => [job.sequence, job.responseStatus, job.status]),
    ).toEqual([
      [0, null, "cancelled"],
      [detail.version, "closed", "pending"],
    ]);

    expect(await context().runner().runBatch()).toMatchObject({
      processed: 1,
      sent: 1,
    });
    const [notice] = context().received();
    expect(JSON.parse(notice.body)).toMatchObject({
      id: queued[1].id,
      type: "form.response.status_changed",
      data: {
        formId: published.id,
        submissionId: receipt.id,
        status: "closed",
        sequence: detail.version,
      },
    });
    for (const value of Object.values(answers))
      expect(notice.body).not.toContain(value);
    expect(
      (await hooks.settings(owner, published.id)).deliveries
        .map((job) => [job.event, job.responseStatus, job.status])
        .sort(),
    ).toEqual([
      ["received", null, "cancelled"],
      ["status_changed", "closed", "sent"],
    ]);

    // A paused webhook hears nothing, and nothing is replayed when it resumes.
    settings = await hooks.save(owner, published.id, {
      expectedRevision: settings.revision,
      endpoint,
      enabled: false,
    });
    await change("new");
    await hooks.save(owner, published.id, {
      expectedRevision: settings.revision,
      endpoint,
      enabled: true,
    });
    expect(await jobs()).toHaveLength(2);
    expect(await context().runner().runBatch()).toMatchObject({ processed: 0 });
  });
}
