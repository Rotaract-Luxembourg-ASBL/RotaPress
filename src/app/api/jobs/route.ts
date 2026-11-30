import { createHash, timingSafeEqual } from "node:crypto";
import { config } from "@/core/config";
import { DomainError } from "@/core/DomainError";
import { services } from "@/composition/services";
import { runScheduledJobs } from "@/composition/scheduled_jobs";
import { ScheduledRunLog } from "@/infrastructure/hosting/scheduled_runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
let running = false;

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Cron entry point for shared Node hosting, where no supervisor process exists:
 * `curl --config <data folder>/cron.curl` every few minutes runs the same bounded
 * jobs as `jobs:run`, in this process and with the restricted runtime account.
 * Only an installation with ROTAPRESS_CRON_KEY_SHA256 has this endpoint, and only
 * the cron key may use it. Responses carry no job details; summaries go to the log.
 */
export async function POST(request: Request) {
  const expected = config.ROTAPRESS_CRON_KEY_SHA256;
  if (!expected) return new Response(null, { status: 404, headers: noStore });
  const presented = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (
    !presented ||
    !timingSafeEqual(digest(presented), Buffer.from(expected, "hex"))
  ) {
    try {
      await services.limiter.consume("cron-key", "global", 20);
    } catch (error) {
      if (error instanceof DomainError)
        return new Response(null, { status: 429, headers: noStore });
      throw error;
    }
    return new Response(null, { status: 401, headers: noStore });
  }
  // One batch at a time per process; the runners also lease their own work.
  if (running) return new Response(null, { status: 409, headers: noStore });
  running = true;
  // The installation status page shows when the task last ran.
  const runs = config.ROTAPRESS_DATA_DIR
    ? new ScheduledRunLog(config.ROTAPRESS_DATA_DIR)
    : null;
  const note = (record: () => Promise<void> | undefined) =>
    record()?.catch(() =>
      console.error(
        JSON.stringify({ event: "jobs_status_unsaved", code: "STATUS_WRITE_FAILED" }),
      ),
    );
  try {
    await note(() => runs?.started());
    await runScheduledJobs(services, (summary) =>
      console.log(JSON.stringify(summary)),
    );
    await note(() => runs?.finished("succeeded"));
    return new Response(null, { status: 204, headers: noStore });
  } catch {
    await note(() => runs?.finished("failed"));
    // Never log exception details, addresses, answers or environment values.
    console.error(
      JSON.stringify({ event: "jobs_failed", code: "JOB_RUN_UNAVAILABLE" }),
    );
    return new Response(null, { status: 500, headers: noStore });
  } finally {
    running = false;
  }
}
