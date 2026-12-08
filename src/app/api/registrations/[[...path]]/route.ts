import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json, readMutation } from "@/core/http";
import { renderSVG } from "uqr";
type Context = { params: Promise<{ path?: string[] }> };

/** The booking's QR code: the scan address only, drawn on the server. */
function passImage(url: string) {
  return new Response(renderSVG(url, { ecc: "M", border: 4, pixelSize: 8 }), {
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
export async function GET(request: Request, context: Context) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to view your registrations.");
    const path = (await context.params).path ?? [];
    if (path.length === 2 && path[1] === "pass") {
      await services.limiter.consume("registration-pass", actor.userId, 60);
      return passImage(await services.checkIn.pass(actor, path[0]));
    }
    if (path.length) throw new HttpError(404, "Unavailable.");
    const result = await services.registrations.queryMine(actor, Object.fromEntries(new URL(request.url).searchParams));
    return json({ ...result, registrations: result.items });
  });
}
export async function POST(request: Request, context: Context) {
  return handle(async () => {
    const input = await readMutation(request);
    const actor = await getActor(request.headers);
    if (!actor)
      throw new HttpError(401, "Sign in to manage your registrations.");
    await services.limiter.consume("registrations-write", actor.userId, 30);
    const path = (await context.params).path ?? [];
    if (path.length !== 2 || path[1] !== "cancel")
      throw new HttpError(404, "Unavailable.");
    return json(await services.registrations.cancel(actor, path[0], input));
  });
}
