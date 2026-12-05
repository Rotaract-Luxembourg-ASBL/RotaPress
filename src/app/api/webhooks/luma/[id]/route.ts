import { services } from "@/composition/services";
import { DomainError } from "@/core/authorization/AuthorizationService";
import { handle, HttpError, json, readBoundedBody } from "@/core/http";
import { freshLumaSignature } from "@/integrations/luma/LumaWebhookSignature";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return handle(async () => {
    // The club-wide limit is counted in the service, after the signature verifies.
    if (
      request.headers.get("content-type")?.split(";")[0].trim() !==
      "application/json"
    )
      throw new HttpError(415, "Use a JSON webhook request.");
    const signature = request.headers.get("webhook-signature");
    // No current signature: refused before the body is read or anything is counted.
    if (!freshLumaSignature(signature))
      throw new HttpError(401, "Webhook verification failed.");
    const { id } = await context.params;
    const body = await readBoundedBody(request, 262_144);
    try {
      return json(
        await services.lumaWebhook.receive(id, signature, body),
        202,
      );
    } catch (error) {
      // A local pause is temporary; avoid 410, which pauses the subscription at Luma.
      if (error instanceof DomainError && error.code === "WEBHOOK_PAUSED")
        return json({ error: "Webhook reception is paused." }, 503);
      throw error;
    }
  });
}
