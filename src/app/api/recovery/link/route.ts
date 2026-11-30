import { after } from "next/server";
import { z } from "zod";
import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { DomainError } from "@/core/DomainError";
import { handle, HttpError, json, readMutation } from "@/core/http";
import {
  recoveryLinkEmail,
  type RecoveryLinkSession,
} from "@/core/installation/RecoveryLinkService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.strictObject({ email: recoveryLinkEmail });
/**
 * Without signing in, each entered address has its own allowance, so other
 * addresses cannot use up the owner's. Someone who knows the owner email can,
 * though (and the service's anonymous email caps), which is why a signed-in
 * owner session gets its own allowance below.
 */
const perAddress = { scope: "owner-recovery-address", max: 5, window: 60 };
/**
 * Bounds a flood only. Shared hosting cannot tell visitors apart
 * (ROTAPRESS_PROXY=none), so this is one bucket for the club under a fixed key,
 * never the shared client address, and it is checked before an address is
 * counted so a refused address never uses it up.
 */
const installationCap = { scope: "owner-recovery-requests", max: 60, window: 60 };
/** A recent session of the recorded owner: nobody else can sign in as it. */
const perOwnerSession = { scope: "owner-recovery-session", max: 5, window: 60 };

const limited = () =>
  new HttpError(
    429,
    "Too many requests for a recovery link. Wait a minute, then try again.",
  );

async function counted(work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    if (error instanceof DomainError && error.code === "RATE_LIMITED")
      throw limited();
    throw error;
  }
}

/**
 * "Email a recovery link" on /recovery, shared Node hosting only. The answer is
 * the same whether or not the address is the owner email the installer recorded,
 * and the work runs after the answer, so neither its wording nor its timing tells
 * a visitor anything. Nothing is revoked or issued here: the link is only
 * emailed, and never appears in a response or a log line.
 */
export async function POST(request: Request) {
  return handle(async () => {
    if (!services.recoveryLinks.available) throw new HttpError(404, "Not found.");
    const body = await readMutation(request, 1024);
    const parsed = input.safeParse(body);
    if (!parsed.success)
      throw new HttpError(
        400,
        "Enter the owner email address, for example owner@your-club.org.",
      );
    const { email } = parsed.data;
    const actor = await getActor(request.headers);
    let session: RecoveryLinkSession | undefined;
    if (
      actor &&
      actor.email.trim().toLowerCase() === email &&
      (await services.recoveryLinks.recordedOwnerSession(actor))
    )
      session = { userId: actor.userId, sessionId: actor.sessionId };
    if (session) {
      const { sessionId } = session;
      await counted(() =>
        services.limiter.consume(perOwnerSession.scope, sessionId, perOwnerSession.max, perOwnerSession.window),
      );
    } else {
      if (
        await services.limiter.full(
          installationCap.scope,
          "installation",
          installationCap.max,
          installationCap.window,
        )
      )
        throw limited();
      await counted(async () => {
        await services.limiter.consume(perAddress.scope, email, perAddress.max, perAddress.window);
        await services.limiter.consume(
          installationCap.scope,
          "installation",
          installationCap.max,
          installationCap.window,
        );
      });
    }
    if (!(await services.installation.isComplete()))
      throw new HttpError(
        409,
        "This club is not set up yet. Open /install to email a new setup link instead.",
      );
    after(async () => {
      const outcome = await services.recoveryLinks
        .request(email, session)
        .catch(() => "failed" as const);
      // The outcome only: never the address, the link or a provider answer.
      console.log(JSON.stringify({ event: "owner_recovery_link_requested", outcome }));
    });
    return json({ requested: true }, 202);
  });
}
