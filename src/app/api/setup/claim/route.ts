import { z } from "zod";
import { services } from "@/composition/services";
import { config } from "@/core/config";
import { handle, HttpError, json, readMutation } from "@/core/http";
import { setupCookie } from "@/core/installation/setup_cookie";

/** Exchanges an operator-issued URL fragment for a private cookie. This does
 * not create claims, authenticate a user, or grant membership/ownership. */
export async function POST(request: Request) {
  return handle(async () => {
    const { claim } = z
      .strictObject({ claim: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
      .parse(await readMutation(request, 512));
    await services.limiter.consume("setup-link", "installation", 10);
    if (!(await services.installation.acceptsClaim(claim)))
      throw new HttpError(
        409,
        // Shared hosting has a status page that emails the owner a new link.
        config.ROTAPRESS_CRON_KEY_SHA256 && config.ROTAPRESS_DATA_DIR
          ? `This setup link has expired, was replaced by a newer one or has already been used. To get a new link, open ${config.APP_URL}/install and choose Email a new setup link.`
          : "This setup link has expired or has already been used. Reopen the hosting assistant to get a new link.",
      );
    const response = json({ ready: true });
    response.headers.set(
      "Set-Cookie",
      setupCookie(claim, config.APP_URL.startsWith("https:")),
    );
    return response;
  });
}
