import {
  DomainError,
  type AuthorizationService,
  type TrustedActor,
} from "@/core/authorization/AuthorizationService";

export type InstallStatusAudience = "full" | "minimal";

/**
 * Who may read the shared-hosting status page. Before the club is set up the owner
 * needs it, so everyone sees it. Afterwards only the current owners and
 * administrators do; the decision comes from the trusted session and membership on
 * the server, never from the browser.
 */
export async function installStatusAudience(
  clubSetUp: boolean,
  actor: TrustedActor | null,
  authorization: Pick<AuthorizationService, "require">,
): Promise<InstallStatusAudience> {
  if (!clubSetUp) return "full";
  if (!actor) return "minimal";
  try {
    await authorization.require(actor, "settings.manage");
    return "full";
  } catch (error) {
    if (error instanceof DomainError) return "minimal";
    throw error;
  }
}
