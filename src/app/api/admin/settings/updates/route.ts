import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json, readMutation } from "@/core/http";

export const dynamic = "force-dynamic";

/** Settings → Updates: status for owners and administrators; changes by owners. */
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    return json(await services.updates.workspace(actor));
  });
}
async function mutate(request: Request, operation: "request" | "configure") {
  return handle(async () => {
    const input = await readMutation(request, 512);
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    return json(await services.updates[operation](actor, input));
  });
}
export const POST = (request: Request) => mutate(request, "request");
export const PATCH = (request: Request) => mutate(request, "configure");
