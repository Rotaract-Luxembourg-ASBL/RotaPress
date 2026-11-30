import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json, readMutation } from "@/core/http";

export const dynamic = "force-dynamic";

/** Settings → Backups: status and list for owners and administrators; Back up now for owners. */
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    return json(await services.backups.workspace(actor));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await readMutation(request, 256);
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    return json(await services.backups.request(actor, input));
  });
}
