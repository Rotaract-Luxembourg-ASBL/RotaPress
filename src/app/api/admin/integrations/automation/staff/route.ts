import { staffConnections } from "@/composition/automation";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json, readMutation } from "@/core/http";

async function actor(request: Request) {
  const current = await getActor(request.headers);
  if (!current)
    throw new HttpError(401, "Sign in to review your club's connections.");
  return current;
}

/** Other people's working keys and AI-app connections. Owners only. */
export function GET(request: Request) {
  return handle(async () =>
    json(
      await staffConnections.list(
        await actor(request),
        Object.fromEntries(new URL(request.url).searchParams),
      ),
    ),
  );
}

export function DELETE(request: Request) {
  return handle(async () => {
    const current = await actor(request);
    return json(
      await staffConnections.revoke(current, await readMutation(request, 1024)),
    );
  });
}
