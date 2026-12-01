import { z } from "zod";
import { services } from "@/composition/services";
import { handle, json } from "@/core/http";

const query = z.union([
  z.object({ form: z.uuid(), request: z.uuid() }).strict(),
  z.object({ event: z.uuid(), request: z.uuid() }).strict(),
]);

/**
 * Issues the signed, expiring challenge for one public form response. It is
 * stateless and reads no club data, so it needs no database or rate limit; the
 * submission route checks the answer and counts the response.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const values = query.parse(
      Object.fromEntries(new URL(request.url).searchParams),
    );
    return json(
      "form" in values
        ? services.submissionCheck.issue("form", values.form, values.request)
        : services.submissionCheck.issue(
            "registration",
            values.event,
            values.request,
          ),
    );
  });
}
