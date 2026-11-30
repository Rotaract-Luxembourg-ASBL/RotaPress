import { z } from "zod";
import { services } from "@/composition/services";
import { config } from "@/core/config";
import { handle, HttpError, json, readMutation } from "@/core/http";
import { recoveryCookie } from "@/core/installation/recovery_cookie";
import { recoveryLinkSecret } from "@/core/installation/RecoveryLinkService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.strictObject({ link: recoveryLinkSecret });

/**
 * Moves an opened recovery link from the page's URL fragment into a private
 * cookie for the recovery requests. It looks nothing up and answers the same
 * for any well-formed link, so it reveals nothing and needs no limit; the link
 * is checked once the owner has signed in.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!services.recoveryLinks.available) throw new HttpError(404, "Not found.");
    const parsed = input.safeParse(await readMutation(request, 512));
    if (!parsed.success)
      throw new HttpError(
        400,
        "This recovery link is incomplete. Open it again from the email, or ask for a new link.",
      );
    const response = json({ opened: true });
    response.headers.set(
      "Set-Cookie",
      recoveryCookie(parsed.data.link, config.APP_URL.startsWith("https:")),
    );
    return response;
  });
}
