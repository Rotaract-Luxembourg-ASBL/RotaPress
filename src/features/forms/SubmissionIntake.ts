import "server-only";
import { and, eq, isNull, or } from "drizzle-orm";
import { insertReturning, sqlClock } from "@engine";
import { formWebhook, formWebhookDelivery } from "@schema/form-webhooks";
import { form, formNotification, formSubmission } from "@schema/forms";
import {
  DomainError,
  requireVerifiedActor,
  type Transaction,
  type TrustedActor,
} from "../../core/authorization/AuthorizationService";
import { RequestLimiter } from "../../core/RequestLimiter";
import type { Database } from "../../infrastructure/database/client";
import { MembershipService } from "../members/MembershipService";
import { FormRepository } from "./FormRepository";
import { SubmissionRepository } from "./SubmissionRepository";
import { submissionHash, validateAnswers } from "./form_answers";
import {
  formDefinitionSchema,
  formSubmitSchema,
  savedFormSettings,
} from "./form_schemas";
import { thankYouRecipient } from "./form_thank_you";
import type { SubmissionReceipt } from "./form_types";

/**
 * The address in a response is unverified, so one address receives only a few
 * thank-you emails an hour however often it is typed into the club's forms.
 * Responses over the limit are still saved; only the email is skipped.
 */
export const thankYouLimit = { max: 3, windowSeconds: 60 * 60 };

/** Reused by normal submissions and capacity-bound registration in the caller's transaction. */
export class SubmissionIntake {
  private readonly forms: FormRepository;
  private readonly repository: SubmissionRepository;
  private readonly limiter: RequestLimiter;
  constructor(
    db: Database,
    private readonly memberships: MembershipService,
  ) {
    this.forms = new FormRepository(db);
    this.repository = new SubmissionRepository(db);
    this.limiter = new RequestLimiter(db);
  }
  private async mayThank(recipient: string): Promise<boolean> {
    try {
      await this.limiter.consume(
        "form-thank-you",
        recipient,
        thankYouLimit.max,
        thankYouLimit.windowSeconds,
      );
      return true;
    } catch (error) {
      if (error instanceof DomainError && error.code === "RATE_LIMITED")
        return false;
      throw error;
    }
  }
  async accept(
    actor: TrustedActor | null,
    current: typeof form.$inferSelect,
    input: unknown,
    tx: Transaction,
  ): Promise<SubmissionReceipt> {
    const values = formSubmitSchema.parse(input);
    const organizationId = current.organizationId;
    const formId = current.id;
    const applicant = actor;
    if (applicant) requireVerifiedActor(applicant);
    if (["membership", "registration"].includes(current.kind)) {
      if (!applicant)
        throw new DomainError(
          "VERIFIED_IDENTITY_REQUIRED",
          "Sign in and verify your email before applying.",
          401,
        );
      requireVerifiedActor(applicant);
    }
    const version = await this.forms.version(
      values.versionId,
      formId,
      organizationId,
      tx,
    );
    const definition = formDefinitionSchema.parse(version.definition);
    const answers = validateAnswers(definition, values.answers);
    const hash = submissionHash(version.id, answers, applicant?.userId ?? null);
    const existing = await this.repository.replay(
      formId,
      organizationId,
      values.requestId,
      tx,
    );
    if (existing) {
      if (existing.payloadHash !== hash)
        throw new DomainError(
          "SUBMISSION_REPLAY_CONFLICT",
          "This submission key was already used for a different response. Start a new response.",
          409,
        );
      return receipt(existing, true, definition.successMessage);
    }
    if (current.archived || !current.publishedVersionId)
      throw new DomainError("FORM_NOT_FOUND", "This form is unavailable.", 404);
    if (current.publishedVersionId !== version.id)
      throw new DomainError(
        "FORM_VERSION_CHANGED",
        "This form has changed. Reload it before submitting a new response.",
        409,
      );
    let membershipStatus: "pending" | "approved" | null = null;
    if (applicant && current.kind === "membership") {
      const applied = await this.memberships.applyInTransaction(applicant, tx);
      if (
        !applied ||
        (applied.status !== "pending" && applied.status !== "approved")
      ) {
        throw new DomainError(
          "MEMBERSHIP_APPLICATION_FAILED",
          "The membership application could not be saved.",
          409,
        );
      }
      membershipStatus = applied.status;
    }
    const [submission] = await insertReturning(tx, formSubmission, {
      organizationId,
      formId,
      versionId: version.id,
      requestId: values.requestId,
      payloadHash: hash,
      answers,
      submittedByUserId: applicant?.userId ?? null,
      membershipStatus,
    });
    const settings = savedFormSettings(current);
    // The visitor's address comes from validated answers and receives only the
    // club's confirmation message, queued with the response like the alerts.
    const visitor = settings.thankYou
      ? thankYouRecipient(definition, answers)
      : null;
    if (visitor && (await this.mayThank(visitor)))
      await tx.insert(formNotification).values({
        organizationId,
        formId,
        submissionId: submission.id,
        recipient: visitor,
        kind: "thank_you",
        reviewedAt: sqlClock(),
      });
    if (settings.recipients.length) {
      await tx.insert(formNotification).values(
        settings.recipients.map((recipient) => ({
          organizationId,
          formId,
          submissionId: submission.id,
          recipient,
          reviewedAt: sqlClock(),
        })),
      );
    }
    // The form's own webhook and the club's webhook for every form each hear once.
    const webhooks = await tx
      .select()
      .from(formWebhook)
      .where(
        and(
          eq(formWebhook.organizationId, organizationId),
          or(eq(formWebhook.formId, formId), isNull(formWebhook.formId)),
          eq(formWebhook.enabled, true),
        ),
      );
    if (webhooks.length)
      await tx.insert(formWebhookDelivery).values(
        webhooks.map((webhook) => ({
          organizationId,
          formId,
          submissionId: submission.id,
          webhookId: webhook.id,
          revision: webhook.revision,
          reviewedAt: sqlClock(),
        })),
      );
    return receipt(submission, false, definition.successMessage);
  }
}
function receipt(
  row: typeof formSubmission.$inferSelect,
  duplicate: boolean,
  message: string,
): SubmissionReceipt {
  return {
    id: row.id,
    receivedAt: row.createdAt.toISOString(),
    duplicate,
    membershipStatus: row.membershipStatus,
    message,
  };
}
