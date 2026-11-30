import { Readable } from "node:stream";
import { services } from "@/composition/services";
import { getActor } from "@/core/auth/actor";
import { handle, HttpError, json } from "@/core/http";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Downloads one finished backup: owners only, with the current session checked
 * on the server for every request. The archive is streamed from the private data
 * folder and never stored by browsers or proxies. With `?check=1` it only says
 * whether the download can start, so the page can explain a refusal.
 */
export async function GET(request: Request, context: Context) {
  return handle(async () => {
    const actor = await getActor(request.headers);
    if (!actor) throw new HttpError(401, "Sign in to continue.");
    const { id } = await context.params;
    if (new URL(request.url).searchParams.get("check") === "1")
      return json(await services.backups.downloadCheck(actor, id));
    const { filename, stream } = await services.backups.download(actor, id);
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  });
}
