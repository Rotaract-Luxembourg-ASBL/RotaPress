import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseEnv, promisify } from "node:util";
import { z } from "zod";
import { testDatabaseUrls, testEngine } from "../support/database";
import { startLumaFixture } from "./luma-provider-fixture.mjs";
import { jobFailureMessage, unexpectedJobOutput } from "./job-failure";

const receipt = z.object({
  event: z.string(),
  processed: z.number(),
  sent: z.number().optional(),
  published: z.number().optional(),
  succeeded: z.number().optional(),
});
/** Real process invocations, restricted to the isolated test database and Mailpit. */
export async function runLocalTestJobs(origin: string, lumaFixture = false) {
  // The restricted runtime account of the disposable local rotapress_test database.
  const { runtime } = await testDatabaseUrls();
  const local = parseEnv(await readFile(".env.local", "utf8"));
  if (new URL(runtime).username !== "rotapress_app")
    throw new Error(
      "Browser jobs require the disposable local test database, restricted runtime role and Mailpit.",
    );
  if (
    lumaFixture &&
    !/^[a-f0-9]{64}$/.test(process.env.ROTAPRESS_TEST_ENCRYPTION_KEY ?? "")
  )
    throw new Error("Browser fixture key is required.");
  const fixture = lumaFixture ? await startLumaFixture() : undefined;
  const env = {
    ...process.env,
    ...local,
    DATABASE_ENGINE: testEngine,
    DATABASE_URL: runtime,
    // tsx resolves @engine and @schema for the engine under test.
    TSX_TSCONFIG_PATH:
      testEngine === "mariadb" ? "db/mariadb/tsconfig.json" : "tsconfig.json",
    APP_URL: origin,
    LUMA_API_REQUESTS_ENABLED: "false",
    FORM_WEBHOOK_REQUESTS_ENABLED: "false",
    CALENDAR_FEED_REQUESTS_ENABLED: "false",
    EMAIL_REMOTE_DELIVERY_ENABLED: "false",
    ROTAPRESS_ENVIRONMENT: "test",
    EMAIL_PROVIDER: "development",
    LUMA_FIXTURE_ORIGIN: fixture?.origin,
    INTEGRATION_ENCRYPTION_KEY: lumaFixture
      ? process.env.ROTAPRESS_TEST_ENCRYPTION_KEY
      : local.INTEGRATION_ENCRYPTION_KEY,
  };
  let result: { stdout: string } | { failure: string };
  try {
    result = await promisify(execFile)(
      process.execPath,
      ["--conditions=react-server", "--import", "tsx", "scripts/jobs.ts"],
      { windowsHide: true, timeout: 30_000, env },
    );
  } catch (error) {
    // Node's exec errors carry the child's command and output; never propagate
    // them. Only a redacted summary leaves this function.
    result = { failure: jobFailureMessage(error, env, 30) };
  } finally {
    fixture?.close();
  }
  if ("failure" in result) throw new Error(result.failure);
  return result.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      try {
        return receipt.parse(JSON.parse(line));
      } catch {
        throw new Error(unexpectedJobOutput(line, env));
      }
    });
}
