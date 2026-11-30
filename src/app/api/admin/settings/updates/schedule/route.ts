import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json, readMutation } from "@/core/http";

export const dynamic = "force-dynamic";

/**
 * Settings → Updates, scheduled tasks: whether they run (owners and
 * administrators); the commands and adding them to Cron Jobs (owners).
 */
export async function GET(request: Request) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    return json(await services.scheduledTasks.workspace(actor));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await readMutation(request, 512);
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    return json(await services.scheduledTasks.add(actor, input));
  });
}
