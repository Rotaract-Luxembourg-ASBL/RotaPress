import { services } from "@/composition/services";
import { emailDelivery } from "@/composition/email";
import { getActor } from "@/core/auth/actor";
import { googleAuthStore } from "@/core/auth/google_configuration";
import { handle, json } from "@/core/http";
import { featureForCapability } from "@/core/features/feature_catalogue";
import { readSetupClaim } from "@/core/installation/setup_cookie";

async function signInChoices(installed: boolean) {
  if (!installed) return { googleOnly: false, recentSignInHours: 12 };
  const policy = await services.organization.signInPolicy();
  return {
    googleOnly: policy.googleOnly,
    recentSignInHours: policy.recentSignInHours,
  };
}

export async function GET(request: Request) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    const access = await services.authorization.optional(actor);
    const eventAccess = await services.events.hasAccess(actor);
    const responseAccess =
      eventAccess && (await services.events.hasResponseAccess(actor));
    const features = await services.authorization.features.installed();
    const installed = await services.installation.isComplete();
    return json({
      actor: actor ? { email: actor.email } : null,
      membership: actor ? await services.members.own(actor) : null,
      capabilities: [
        ...(access?.capabilities ?? []),
        ...(eventAccess ? ["events.access"] : []),
        ...(responseAccess ? ["events.responses.access"] : []),
      ].filter((capability) => {
        const key = featureForCapability(capability);
        return !key || features[key];
      }),
      features,
      installed,
      // Only setup asks; afterwards the club's own account is managed in Email settings.
      setupEmailReady: installed || (await emailDelivery.ready(null)),
      setupClaimReady:
        !installed &&
        (await services.installation.acceptsClaim(
          readSetupClaim(request.headers),
        )),
      googleConfigured: await googleAuthStore.enabled(),
      signIn: await signInChoices(installed),
    });
  });
}
