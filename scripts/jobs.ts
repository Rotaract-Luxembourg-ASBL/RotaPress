import { resolve } from "node:path";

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
    await runScheduledJobs(services, (summary) =>
      console.log(JSON.stringify(summary)),
    );
  } finally {
    await closeDatabase();
  }
}

void main().catch(() => {
  // Never print exception details, addresses, answers or environment values.
  console.error(
    JSON.stringify({
      event: "jobs_failed",
      code: "JOB_RUN_UNAVAILABLE",
    }),
  );
  process.exitCode = 1;
});
