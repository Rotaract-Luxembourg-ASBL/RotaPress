import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { DomainError } from "../DomainError";
import type { InstallationStore } from "./installation_store";

/*
 * A new owner setup link for a shared-hosting installation whose first link
 * expired, requested from the installation status page. The link is emailed only
 * to the owner email the installer recorded; the person asking learns nothing
 * about that address. A new claim replaces the previous one, lasts one hour like
 * the installer's, and setup still needs the nominated owner's verified email.
 */

/** As long as the installer's claim (install_steps.mjs: one hour). */
export const setupLinkLifetimeMs = 60 * 60_000;
/** Emails to the owner per hour, so repeated requests cannot flood the mailbox. */
export const setupLinkEmailsPerHour = 3;

export const setupLinkEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

/** Never shown to the person asking: the page says the same thing every time. */
export type SetupLinkOutcome = "sent" | "ignored" | "limited" | "undelivered";

export type SetupLinkMailer = {
  sendSetupLink(email: string, link: string): Promise<void>;
};
export type SetupLinkLimiter = {
  consume(
    scope: string,
    identity: string,
    max: number,
    windowSeconds?: number,
  ): Promise<void>;
};
/** The installer's private copy of the first link, replaced by a short note. */
export type SetupLinkCopy = { replaced(at: Date): Promise<void> };

class Undelivered extends Error {}

const digest = (claim: string) =>
  createHash("sha256").update(claim).digest("hex");
const sameEmail = (left: string, right: string) =>
  left.trim().toLowerCase() === right;

export class SetupLinkService<Tx> {
  constructor(
    private readonly store: InstallationStore<Tx>,
    private readonly mailer: SetupLinkMailer,
    private readonly limiter: SetupLinkLimiter,
    private readonly appUrl: string,
    private readonly copy: SetupLinkCopy | null = null,
    private readonly now = () => new Date(),
  ) {}

  /**
   * Emails a new setup link when `input` is the recorded owner email of an
   * installation nobody has set up yet. Runs after the response is sent.
   */
  async request(input: unknown): Promise<SetupLinkOutcome> {
    const email = setupLinkEmail.parse(input);
    const state = await this.store.readState();
    if (!state || state.completedAt || !sameEmail(state.nominatedEmail, email))
      return "ignored";
    try {
      await this.limiter.consume(
        "setup-link-email",
        "installation",
        setupLinkEmailsPerHour,
        60 * 60,
      );
    } catch (error) {
      if (error instanceof DomainError && error.code === "RATE_LIMITED")
        return "limited";
      throw error;
    }
    const claim = randomBytes(32).toString("base64url");
    let sent: boolean;
    try {
      sent = await this.store.transaction(async (session) => {
        // The row lock orders this against setup and other requests.
        const current = await session.lockState();
        if (
          !current ||
          current.completedAt ||
          !sameEmail(current.nominatedEmail, email)
        )
          return false;
        await session.replaceClaim(
          digest(claim),
          new Date(this.now().getTime() + setupLinkLifetimeMs),
        );
        // Sent before commit: when the email fails, the previous link keeps working.
        await this.mailer
          .sendSetupLink(current.nominatedEmail, `${this.appUrl}/setup#setup=${claim}`)
          .catch(() => {
            throw new Undelivered();
          });
        return true;
      });
    } catch (error) {
      if (error instanceof Undelivered) return "undelivered";
      throw error;
    }
    if (!sent) return "ignored";
    // The file is only a convenience; the claim and email already succeeded.
    await this.copy?.replaced(this.now()).catch(() => undefined);
    return "sent";
  }
}
