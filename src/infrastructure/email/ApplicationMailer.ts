import "server-only";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { DomainError } from "@/core/DomainError";
import { installation, organization } from "@schema/club";
import { EmailTemplateReader } from "@/integrations/email/EmailTemplateReader";
import type { Database } from "../database/client";
import type { EmailDelivery } from "@/integrations/email/EmailDelivery";
import type { CalendarEmailPreferences } from "@/features/calendar/CalendarEmailPreferences";
import {
  emailTemplateCatalogue,
  renderEmail,
} from "@/integrations/email/email_templates";
import { setupLinkMessage } from "@/integrations/email/setup_link_email";
import { ownerRecoveryMessage } from "@/integrations/email/owner_recovery_email";
import { formThankYouMessage } from "@/integrations/email/form_thank_you_email";
import type {
  EmailTemplateKey,
  EmailTemplateTarget,
} from "@/integrations/email/email_schemas";

/** One application mailer for Better Auth, forms and Calendar; transport details stay outside features. */
export class ApplicationMailer {
  constructor(
    private readonly db: Database,
    private readonly delivery: EmailDelivery,
    private readonly preferences: CalendarEmailPreferences,
  ) {}
  private async send(
    email: string,
    key: EmailTemplateKey,
    messageId: string,
    content: { code?: string; actionUrl?: string; unsubscribeUrl?: string },
    target?: EmailTemplateTarget,
  ) {
    const [club] = await this.db
      .select({ id: organization.id, name: organization.name })
      .from(installation)
      .innerJoin(organization, eq(organization.id, installation.organizationId))
      .where(eq(installation.id, 1));
    const template = club
      ? await new EmailTemplateReader(this.db).resolve(club.id, key, target)
      : emailTemplateCatalogue[key].defaults;
    await this.delivery.send(
      {
        to: email,
        messageId,
        ...renderEmail(key, template, {
          ...content,
          clubName: club?.name ?? "RotaPress",
        }),
      },
      club?.id ?? null,
    );
  }
  async sendVerificationCode(email: string, code: string) {
    const [state] = await this.db
      .select()
      .from(installation)
      .where(eq(installation.id, 1));
    if (!state?.completedAt) {
      await this.delivery.senderInUse(null);
      if (
        !state?.claimHash ||
        !state.claimExpiresAt ||
        state.claimExpiresAt.getTime() <= Date.now() ||
        state.nominatedEmail.toLowerCase() !== email.trim().toLowerCase()
      )
        throw new DomainError(
          "SETUP_EMAIL_UNAVAILABLE",
          "Owner sign-in is unavailable for this address or the setup claim has expired. Contact the server administrator.",
          409,
        );
    }
    return this.send(
      email,
      "verification",
      `<signin-${randomUUID()}@rotapress.local>`,
      { code },
    );
  }
  /** A new owner setup link, from the account set up during installation (shared hosting, before setup). */
  async sendSetupLink(email: string, link: string) {
    const sender = await this.delivery.senderInUse(null);
    await this.delivery.sendWith(
      {
        to: email,
        messageId: `<setup-${randomUUID()}@rotapress.local>`,
        ...setupLinkMessage({ clubName: sender.from.name, link }),
      },
      sender,
    );
  }
  /**
   * An owner recovery link (shared hosting). It goes through the club's email
   * connection, like sign-in codes, so it arrives wherever those arrive.
   */
  async sendOwnerRecoveryLink(email: string, link: string) {
    const [club] = await this.db
      .select({ id: organization.id, name: organization.name })
      .from(installation)
      .innerJoin(organization, eq(organization.id, installation.organizationId))
      .where(eq(installation.id, 1));
    await this.delivery.send(
      {
        to: email,
        messageId: `<recovery-${randomUUID()}@rotapress.local>`,
        ...ownerRecoveryMessage({ clubName: club?.name ?? "RotaPress", link }),
      },
      club?.id ?? null,
    );
  }
  sendSubmissionNotification(
    email: string,
    administrationUrl: string,
    messageId: string,
    formId: string,
  ) {
    return this.send(
      email,
      "form_submission",
      messageId,
      {
        actionUrl: administrationUrl,
      },
      { kind: "form", id: formId },
    );
  }
  /**
   * The confirmation a form sends to the address its visitor entered. The
   * content is the club's own confirmation message; answers never leave.
   */
  async sendSubmissionThankYou(
    email: string,
    content: { formTitle: string; message: string },
    messageId: string,
  ) {
    const [club] = await this.db
      .select({ id: organization.id, name: organization.name })
      .from(installation)
      .innerJoin(organization, eq(organization.id, installation.organizationId))
      .where(eq(installation.id, 1));
    await this.delivery.send(
      {
        to: email,
        messageId,
        autoSubmitted: "auto-replied",
        ...formThankYouMessage({
          clubName: club?.name ?? "RotaPress",
          ...content,
        }),
      },
      club?.id ?? null,
    );
  }
  sendCalendarNotification(
    email: string,
    kind: "update" | "reminder",
    calendarUrl: string,
    messageId: string,
    subscription: { id: string; emailVersion: string; calendarId: string },
  ) {
    return this.send(
      email,
      kind === "update" ? "calendar_update" : "calendar_reminder",
      messageId,
      {
        actionUrl: calendarUrl,
        unsubscribeUrl: this.preferences.link(
          subscription.id,
          subscription.emailVersion,
        ),
      },
      { kind: "calendar", id: subscription.calendarId },
    );
  }
}
