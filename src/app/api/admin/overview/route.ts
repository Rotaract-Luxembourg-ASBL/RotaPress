import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json } from "@/core/http";

/** Counts for the Overview charts, each within the person's own workspace scope. */
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to view the Overview.");
    await services.limiter.consume("overview-read", actor.userId, 60);
    return json(await services.overview.read(actor));
  });
}
