import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type {
  InstallationState,
  InstallationStore,
} from "./installation_store";

/*
 * A new owner setup link for a shared-hosting installation whose first link
 * expired, requested from the installation status page. The link is emailed only
 * to the owner email the installer recorded; the person asking learns nothing
 * about that address. A new claim replaces the previous one once that is ten
 * minutes old, lasts one hour like the installer's, and setup still needs the
 * nominated owner's verified email.
 */

/** As long as the installer's claim (install_steps.mjs: one hour). */
export const setupLinkLifetimeMs = 60 * 60_000;
/**
 * A link younger than this is kept: the owner may be using it right now, and a
 * replacement that lands in spam would leave them with a dead link.
 */
export const setupLinkMinimumAgeMs = 10 * 60_000;
/** Email attempts to the owner, so repeated requests cannot flood the mailbox. */
export const setupLinkEmailsPerHour = 3;
export const setupLinkEmailsPerDay = 10;
const hourMs = 60 * 60_000;
const dayMs = 24 * hourMs;

export const setupLinkEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

/** Never shown to the person asking: the page says the same thing every time. */
export type SetupLinkOutcome =
  "sent" | "ignored" | "recent" | "limited" | "undelivered";

export type SetupLinkMailer = {
  sendSetupLink(email: string, link: string): Promise<void>;
};
/**
 * Private records in the shared-hosting data folder. They hold times only, and
 * outlast the rate-limit table, whose rows Better Auth prunes after a minute.
 */
export type SetupLinkRecords = {
  /** When setup link emails were attempted during the last day. */
  attempts(): Promise<Date[]>;
  attempted(at: Date): Promise<void>;
  /** The installer's private copy of the first link, replaced by a short note. */
  replaced(at: Date): Promise<void>;
};

class Undelivered extends Error {}

const digest = (claim: string) =>
  createHash("sha256").update(claim).digest("hex");
const sameEmail = (left: string, right: string) =>
  left.trim().toLowerCase() === right;
const open = (
  state: InstallationState | null,
  email: string,
): state is InstallationState =>
  Boolean(
    state && !state.completedAt && sameEmail(state.nominatedEmail, email),
  );

export class SetupLinkService<Tx> {
  constructor(
    private readonly store: InstallationStore<Tx>,
    private readonly mailer: SetupLinkMailer,
    private readonly appUrl: string,
    /** Null without a data folder: no caps can be kept, so nothing is sent. */
    private readonly records: SetupLinkRecords | null,
    private readonly now = () => new Date(),
  ) {}

  /**
   * Emails a new setup link when `input` is the recorded owner email of an
   * installation nobody has set up yet. Runs after the response is sent.
   */
  async request(input: unknown): Promise<SetupLinkOutcome> {
    const email = setupLinkEmail.parse(input);
    const records = this.records;
    const state = await this.store.readState();
    if (!records || !open(state, email)) return "ignored";
    if (this.recent(state)) return "recent";
    const claim = randomBytes(32).toString("base64url");
    let outcome: SetupLinkOutcome;
    try {
      outcome = await this.store.transaction(async (session) => {
        // The row lock orders this against setup and other requests, in every
        // application process, so the records below are read and written in turn.
        const current = await session.lockState();
        if (!open(current, email)) return "ignored";
        if (this.recent(current)) return "recent";
        const now = this.now();
        const attempts = (await records.attempts()).map(
          (at) => now.getTime() - at.getTime(),
        );
        if (
          attempts.filter((age) => age < hourMs).length >=
            setupLinkEmailsPerHour ||
          attempts.filter((age) => age < dayMs).length >= setupLinkEmailsPerDay
        )
          return "limited";
        // Counted before sending, so failed attempts count too and a record that
        // cannot be written stops here, with nothing sent or changed.
        await records.attempted(now);
        await session.replaceClaim(
          digest(claim),
          new Date(now.getTime() + setupLinkLifetimeMs),
        );
        // Sent while this transaction holds the installation row: at most about
        // 20 s (the transport's DNS, connection and socket timeouts), and only
        // before setup. Only setup completion and other link requests wait;
        // sign-in codes and the status page read without locking. In return the
        // claim changes only when the email was accepted, so a failed send
        // leaves the previous link working and needs no repair.
        await this.mailer
          .sendSetupLink(
            current.nominatedEmail,
            `${this.appUrl}/setup#setup=${claim}`,
          )
          .catch(() => {
            throw new Undelivered();
          });
        return "sent";
      });
    } catch (error) {
      if (error instanceof Undelivered) return "undelivered";
      throw error;
    }
    if (outcome !== "sent") return outcome;
    // The note is only a convenience; the claim and email already succeeded.
    await records.replaced(this.now()).catch(() => undefined);
    return "sent";
  }

  /** Issued less than the minimum age ago (every claim lasts one hour). */
  private recent(state: InstallationState) {
    if (!state.claimHash || !state.claimExpiresAt) return false;
    const issuedAt = state.claimExpiresAt.getTime() - setupLinkLifetimeMs;
    return this.now().getTime() - issuedAt < setupLinkMinimumAgeMs;
  }
}
