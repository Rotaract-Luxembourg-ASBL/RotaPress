import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  DomainError,
  requireRecentActor,
  requireVerifiedActor,
  type TrustedActor,
} from "../authorization/AuthorizationService";
import {
  organizationIdentitySchema,
  type PublicOrganization,
} from "../organization/organization_schemas";
import { kitIdSchema } from "@/features/cms/kits/catalogue";
import type { InstallationState, InstallationStore } from "./installation_store";

const installationInput = organizationIdentitySchema.extend({
  claim: z.string().min(32).max(256),
  templateId: kitIdSchema.nullable().default(null),
});

function matchesClaim(raw: string, digest: string | null): boolean {
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) return false;
  const submitted = createHash("sha256").update(raw).digest();
  return timingSafeEqual(submitted, Buffer.from(digest, "hex"));
}

function claimIsOpen(state: InstallationState | null): state is InstallationState {
  return Boolean(
    state &&
    !state.completedAt &&
    state.claimExpiresAt &&
    state.claimExpiresAt.getTime() > Date.now(),
  );
}

/** The new club, and whether a chosen website template is live or still a draft. */
export type InstallationResult = PublicOrganization & {
  website: "none" | "published" | "draft";
};

/** Engine-neutral protected owner setup; persistence is supplied by a store. */
export class InstallationService<Tx> {
  constructor(
    private readonly store: InstallationStore<Tx>,
    private readonly website?: {
      selectTemplate(
        actor: TrustedActor,
        input: unknown,
        tx: Tx,
      ): Promise<void>;
      /** False when the website stays a draft; that never fails setup. */
      publishSelected(
        actor: TrustedActor,
        locale: unknown,
        tx: Tx,
      ): Promise<boolean>;
    },
  ) {}

  async isComplete(): Promise<boolean> {
    const state = await this.store.readState();
    return Boolean(state?.completedAt);
  }

  async acceptsClaim(claim: string): Promise<boolean> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(claim)) return false;
    const state = await this.store.readState();
    return claimIsOpen(state) && matchesClaim(claim, state.claimHash);
  }

  async complete(
    actor: TrustedActor,
    input: unknown,
  ): Promise<InstallationResult> {
    requireVerifiedActor(actor);
    requireRecentActor(actor);
    const { claim, templateId, ...identity } = installationInput.parse(input);
    return this.store.transaction(async (session) => {
      // The singleton lock covers verification and every installation write. A second
      // contender sees the consumed claim only after the winner commits.
      const state = await session.lockState();
      if (
        !claimIsOpen(state) ||
        state.nominatedEmail.toLowerCase() !==
          actor.email.trim().toLowerCase() ||
        !matchesClaim(claim, state.claimHash)
      ) {
        throw new DomainError(
          "SETUP_CLAIM_INVALID",
          "The setup claim is unavailable, expired, or not assigned to this verified identity.",
          409,
        );
      }
      const organizationId = await session.createOrganization(identity);
      await session.addApprovedOwner(organizationId, actor.userId);
      await session.markCompleted(organizationId);
      let website: InstallationResult["website"] = "none";
      if (templateId) {
        if (!this.website) throw new Error("Website setup is unavailable.");
        await this.website.selectTemplate(
          actor,
          {
            kitId: templateId,
            locale: identity.locale,
            expectedVersion: 0,
            confirmed: true,
          },
          session.tx,
        );
        // The owner chose this website to go live: it is published through the
        // normal reviewed publication, inside this same transaction. A refused
        // publication leaves the template as a draft and setup still completes.
        website = (await this.website.publishSelected(
          actor,
          identity.locale,
          session.tx,
        ))
          ? "published"
          : "draft";
      }
      await session.recordAudit({
        organizationId,
        actorUserId: actor.userId,
        action: "installation.completed",
        targetId: organizationId,
      });
      return { ...identity, website };
    });
  }
}
