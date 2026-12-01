import type { LimitBucket } from "../../core/RequestLimiter";
import type { FormAnswers, FormDefinition } from "./form_schemas";

/**
 * How many thank-you emails may be queued. The address in a response is
 * unverified, so these stop a form being used to flood one inbox or to spend
 * the club's sending allowance, which sign-in codes also need. A response over
 * a limit is still saved; only its email is skipped.
 */
export const thankYouLimits = {
  addressPerHour: 3,
  addressPerDay: 6,
  formPerHour: 40,
  clubPerHour: 80,
};

/**
 * One mailbox, however it is written: `name+anything@` reaches `name@`, and
 * Gmail also ignores dots. Used only to count, never as the address written to.
 */
export function thankYouMailbox(address: string): string {
  const value = address.trim().toLowerCase();
  const at = value.lastIndexOf("@");
  if (at < 0) return value;
  let name = value.slice(0, at).split("+")[0];
  const host = value.slice(at + 1).replace(/^googlemail\.com$/u, "gmail.com");
  if (host === "gmail.com") name = name.replaceAll(".", "");
  return `${name}@${host}`;
}

/** The buckets one thank-you counts against, always in this order. */
export function thankYouBuckets(
  recipient: string,
  formId: string,
  organizationId: string,
): LimitBucket[] {
  const mailbox = thankYouMailbox(recipient);
  const hour = 60 * 60;
  return [
    {
      scope: "form-thank-you-address-hour",
      identity: mailbox,
      max: thankYouLimits.addressPerHour,
      windowSeconds: hour,
    },
    {
      scope: "form-thank-you-address-day",
      identity: mailbox,
      max: thankYouLimits.addressPerDay,
      windowSeconds: 24 * hour,
    },
    {
      scope: "form-thank-you-form-hour",
      identity: formId,
      max: thankYouLimits.formPerHour,
      windowSeconds: hour,
    },
    {
      scope: "form-thank-you-club-hour",
      identity: organizationId,
      max: thankYouLimits.clubPerHour,
      windowSeconds: hour,
    },
  ];
}

/**
 * Where a thank-you email goes: the first email question the visitor answered.
 * Call it with validated answers only, so the address has passed the server's
 * checks and hidden questions are already excluded.
 */
export function thankYouRecipient(
  definition: FormDefinition,
  answers: FormAnswers,
): string | null {
  for (const field of definition.fields) {
    const value = answers[field.id];
    if (field.type === "email" && typeof value === "string" && value.trim())
      return value.trim().toLowerCase();
  }
  return null;
}
