import "server-only";
import { eq } from "drizzle-orm";
import { installation, organization } from "@schema/club";
import type { Database } from "../../infrastructure/database/client";
import { DomainError } from "../DomainError";
import {
  recentSignInHours,
  type RecentSignInHours,
} from "./recent_authentication";

/** The saved sign-in choice applies to every installed-club entry point. */
export class SignInPolicy {
  constructor(private readonly db: Database) {}

  private async current() {
    const [current] = await this.db
      .select({
        policy: organization.staffAuthPolicy,
        recentSignInHours: organization.recentSignInHours,
      })
      .from(installation)
      .innerJoin(organization, eq(installation.organizationId, organization.id))
      .where(eq(installation.id, 1));
    return current;
  }

  async requiresGoogle(): Promise<boolean> {
    // Before installation, the nominated owner still uses protected email setup.
    return (await this.current())?.policy === "google";
  }

  async requireEmailSignIn(): Promise<void> {
    if (await this.requiresGoogle())
      throw new DomainError(
        "GOOGLE_SIGN_IN_REQUIRED",
        "This club uses Google sign-in. Continue with your Google account.",
        403,
      );
  }

  async acceptsSession(method: string): Promise<boolean> {
    return (await this.sessionRules(method)).accepted;
  }

  /** One read per request: whether the session's method is allowed and how
   * long its sign-in may make sensitive changes. */
  async sessionRules(
    method: string,
  ): Promise<{ accepted: boolean; recentSignInHours: RecentSignInHours }> {
    const current = await this.current();
    return {
      accepted:
        method === "google" ||
        (method === "email-otp" && current?.policy !== "google"),
      recentSignInHours: recentSignInHours(current?.recentSignInHours),
    };
  }
}
