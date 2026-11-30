import { after } from "next/server";
import { z } from "zod";
import { services } from "@/composition/services";
import { config } from "@/core/config";
import { authenticationAddress } from "@/core/auth/request_address";
import { DomainError } from "@/core/DomainError";
import { handle, HttpError, json, readMutation } from "@/core/http";
import { setupLinkEmail } from "@/core/installation/SetupLinkService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.strictObject({ email: setupLinkEmail });

/**
 * "Email a new setup link" on the installation status page of shared Node
 * hosting. The answer is the same whether or not the address is the owner email
 * the installer recorded, and the work runs after the answer, so neither its
 * wording nor its timing tells the visitor anything. The link is only emailed;
 * it never appears in a response or a log line.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!config.ROTAPRESS_CRON_KEY_SHA256 || !config.ROTAPRESS_DATA_DIR)
      throw new HttpError(404, "Not found.");
    const body = await readMutation(request, 1024);
    const parsed = input.safeParse(body);
    if (!parsed.success)
      throw new HttpError(
        400,
        "Enter the owner email address, for example owner@your-club.org.",
      );
    const { email } = parsed.data;
    try {
      // Shared hosting sees every visitor as one client (ROTAPRESS_PROXY=none), so
      // a low limit there would let anyone lock the owner out. The client cap only
      // bounds floods; the low limit counts per address (stored hashed), which
      // other addresses cannot use up and which says nothing about the owner.
      // Windows stay at one minute: Better Auth prunes rate-limit rows older than
      // its longest window (60 s). The email caps live in the service's records.
      await services.limiter.consume(
        "setup-link-requests",
        authenticationAddress(request.headers, config.ROTAPRESS_PROXY),
        60,
        60,
      );
      await services.limiter.consume("setup-link-address", email, 5, 60);
    } catch (error) {
      if (error instanceof DomainError && error.code === "RATE_LIMITED")
        throw new HttpError(
          429,
          "Too many requests for a new setup link. Wait a minute, then try again.",
        );
      throw error;
    }
    if (await services.installation.isComplete())
      throw new HttpError(409, "This club is already set up. Sign in instead.");
    after(async () => {
      const outcome = await services.setupLinks
        .request(email)
        .catch(() => "failed" as const);
      // The outcome only: never the address, the link or a provider answer.
      console.log(JSON.stringify({ event: "setup_link_requested", outcome }));
    });
    return json({ requested: true }, 202);
  });
}
