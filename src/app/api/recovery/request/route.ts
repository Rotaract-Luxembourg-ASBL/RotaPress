import { z } from "zod";
import { services } from "@/composition/services";
import { db } from "@/infrastructure/database/client";
import { getActor } from "@/core/auth/actor";
import { config } from "@/core/config";
import { DomainError } from "@/core/DomainError";
import { handle, HttpError, json, readMutation } from "@/core/http";
import { readRecoveryLink, recoveryCookie } from "@/core/installation/recovery_cookie";
import { RecoveryService } from "@/core/installation/RecoveryService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const input = z.strictObject({ step: z.enum(["start", "finish"]) });

async function signedIn(request: Request) {
  if (!services.recoveryLinks.available) throw new HttpError(404, "Not found.");
  const actor = await getActor(request.headers);
  if (!actor) throw new HttpError(401, "Sign in with the owner email first.");
  return actor;
}

/** A link that can no longer be used is forgotten, so the page offers a new one. */
function forgetting(error: unknown): Response {
  if (!(error instanceof DomainError)) throw error;
  if (error.code !== "RECOVERY_LINK_INVALID" && error.code !== "RECOVERY_CLAIM_INVALID")
    throw error;
  const response = json({ error: error.message }, error.status);
  response.headers.set("Set-Cookie", recoveryCookie("", config.APP_URL.startsWith("https:")));
  return response;
}

/** The signed-in owner's recovery progress; nothing for anyone else. */
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await signedIn(request);
    await services.limiter.consume("owner-recovery-progress", actor.userId, 30, 60);
    return json(
      await services.recoveryLinks.progress(actor, readRecoveryLink(request.headers) !== ""),
    );
  });
}

/**
 * `start`: the opened link and the current verified sign-in ask the scheduled
 * task to revoke the owner's other sessions and issue the claim. `finish`:
 * redeems that claim through the existing owner recovery once it is issued.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const body = await readMutation(request, 256);
    const actor = await signedIn(request);
    const { step } = input.parse(body);
    const link = readRecoveryLink(request.headers);
    if (!link)
      throw new HttpError(
        409,
        "Open the recovery link from your email in this browser first.",
      );
    if (step === "start") {
      await services.limiter.consume("owner-recovery-start", actor.userId, 5, 60);
      try {
        return json(await services.recoveryLinks.start(actor, link));
      } catch (error) {
        return forgetting(error);
      }
    }
    // The same allowance as pasting a claim from Terminal.
    await services.limiter.consume("recovery", actor.userId, 5);
    const progress = await services.recoveryLinks.progress(actor, true);
    if (progress.state !== "ready")
      throw new HttpError(
        409,
        progress.state === "waiting"
          ? "RotaPress is still waiting for the update task. Keep this page open."
          : "There is no recovery to finish. Open your recovery link again, or ask for a new one.",
      );
    try {
      await new RecoveryService(db).complete(actor, { claim: link });
    } catch (error) {
      return forgetting(error);
    }
    const response = json({ recovered: true });
    response.headers.set("Set-Cookie", recoveryCookie("", config.APP_URL.startsWith("https:")));
    return response;
  });
}
