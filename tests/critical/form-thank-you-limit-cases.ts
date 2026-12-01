import { randomUUID } from "node:crypto";
import { and, count, eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { rateLimit } from "@schema/auth";
import { formNotification } from "@schema/forms";
import type { TrustedActor } from "../../src/core/authorization/AuthorizationService";
import { limiterKey } from "../../src/core/RequestLimiter";
import type { FormService } from "../../src/features/forms/FormService";
import type { SubmissionService } from "../../src/features/forms/SubmissionService";
import {
  thankYouLimits,
  thankYouMailbox,
} from "../../src/features/forms/form_thank_you";
import type { PublicFormDto } from "../../src/features/forms/form_types";
import type { Database } from "../../src/infrastructure/database/client";

type Context = {
  db: Database;
  forms: FormService;
  submissions: SubmissionService;
  installedClub: () => Promise<{ owner: TrustedActor }>;
  contact: (owner: TrustedActor) => Promise<PublicFormDto>;
  contactAnswers: Record<string, string>;
};

/** A form must not become a way to flood an inbox or spend the club's sending allowance. */
export function registerThankYouLimitCases(context: () => Context) {
  it("C05 caps thank-you emails per mailbox, per form and per club, also under concurrent responses", async () => {
    const { db, forms, submissions, installedClub, contact, contactAnswers } =
      context();
    expect(thankYouMailbox("Victim+spam@Example.test")).toBe(
      "victim@example.test",
    );
    expect(thankYouMailbox("v.i.c.tim+x@googlemail.com")).toBe(
      "victim@gmail.com",
    );
    expect(thankYouMailbox("first.last@example.test")).toBe(
      "first.last@example.test",
    );

    const { owner } = await installedClub();
    const thanking = async () => {
      const form = await contact(owner);
      await forms.updateSettings(owner, form.id, {
        recipients: [],
        retentionDays: null,
        thankYou: true,
      });
      return form;
    };
    const respond = (form: PublicFormDto, email: string) =>
      submissions.submit(null, form.id, {
        versionId: form.versionId,
        requestId: randomUUID(),
        answers: { ...contactAnswers, email },
      });
    const queued = async (form: PublicFormDto) => {
      const [row] = await db
        .select({ total: count() })
        .from(formNotification)
        .where(
          and(
            eq(formNotification.formId, form.id),
            eq(formNotification.kind, "thank_you"),
          ),
        );
      return Number(row.total);
    };
    // Buckets outlive a test run in a database that is not recreated.
    const run = randomUUID().slice(0, 8);
    const mailbox = `victim${run}@example.test`;
    const nextHour = () =>
      db
        .update(rateLimit)
        .set({ lastRequest: Date.now() - 61 * 60_000 })
        .where(
          eq(rateLimit.key, limiterKey("form-thank-you-address-hour", mailbox)),
        );

    // Tags and capitals are the same mailbox: the fourth in an hour is skipped.
    const first = await thanking();
    for (const email of [
      mailbox,
      `victim${run}+1@example.test`,
      `VICTIM${run}+two@example.test`,
      `victim${run}+3@example.test`,
    ])
      expect((await respond(first, email)).duplicate).toBe(false);
    expect(await queued(first)).toBe(thankYouLimits.addressPerHour);

    // The next hour allows more, up to the daily cap; responses are always saved.
    await nextHour();
    for (let index = 0; index < thankYouLimits.addressPerHour; index++)
      await respond(first, `victim${run}+later${index}@example.test`);
    expect(await queued(first)).toBe(thankYouLimits.addressPerDay);
    await nextHour();
    await respond(first, mailbox);
    expect(await queued(first)).toBe(thankYouLimits.addressPerDay);

    // One form sends only so many an hour, whoever the visitors are.
    const busy = await thanking();
    for (let index = 0; index <= thankYouLimits.formPerHour; index++)
      await respond(busy, `guest${run}-${index}@example.test`);
    expect(await queued(busy)).toBe(thankYouLimits.formPerHour);

    // Concurrent responses share the response's own connection: with a second
    // one per response, more responses than pooled connections would stall.
    const crowd = await thanking();
    const receipts = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        respond(crowd, `crowd${run}-${index}@example.test`),
      ),
    );
    expect(new Set(receipts.map((receipt) => receipt.id)).size).toBe(12);
    expect(await queued(crowd)).toBe(12);

    // And the whole club has an hourly ceiling, leaving room for sign-in codes.
    const used = thankYouLimits.addressPerDay + thankYouLimits.formPerHour + 12;
    const remaining = thankYouLimits.clubPerHour - used;
    expect(remaining).toBeGreaterThan(0);
    const late = await thanking();
    for (let index = 0; index <= remaining; index++)
      await respond(late, `late${run}-${index}@example.test`);
    expect(await queued(late)).toBe(remaining);
  }, 90_000);
}
