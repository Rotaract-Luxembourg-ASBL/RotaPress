import { resolve } from "node:path";

// The last job summary printed; a failure names it so the failing job is known.
let lastReported = "none";

/**
 * Prints one failure line without exception details, addresses, answers or
 * environment values: only fixed job names and a driver or domain error code.
 */
function reportFailure(error: unknown) {
  const failure = error as { code?: unknown; cause?: { code?: unknown } };
  const code = [failure?.code, failure?.cause?.code].find(
    (value) => typeof value === "string" && /^[A-Z0-9_]{2,64}$/.test(value),
  );
  console.error(
    JSON.stringify({
      event: "jobs_failed",
      code: "JOB_RUN_UNAVAILABLE",
      after: lastReported,
      ...(code ? { reason: code } : {}),
    }),
  );
  process.exitCode = 1;
}
// Node would otherwise print a rejected query with its parameters.
process.on("unhandledRejection", reportFailure);

async function main() {
  // Configuration must load before importing server-only modules. No migrations
  // run here: the worker uses the same restricted runtime role as the app.
  if (process.env.ROTAPRESS_DEPLOYMENT !== "hosted")
    process.loadEnvFile(resolve(".env.local"));
  const { services } = await import("../src/composition/services");
  const { runScheduledJobs } = await import(
    "../src/composition/scheduled_jobs"
  );
  const { closeDatabase } = await import(
    "../src/infrastructure/database/client"
  );
  try {
    await runScheduledJobs(services, (summary) => {
      lastReported = summary.event;
      console.log(JSON.stringify(summary));
    });
  } finally {
    await closeDatabase();
  }
}

void main().catch(reportFailure);
