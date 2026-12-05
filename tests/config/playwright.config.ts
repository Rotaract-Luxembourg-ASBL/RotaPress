import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { smokeOrigin } from "../../scripts/smoke_origin.mjs";

process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(".local/browsers");
// Shared by the isolated browser app and fresh worker processes; never persisted or logged.
process.env.ROTAPRESS_TEST_ENCRYPTION_KEY ??= randomBytes(32).toString("hex");

export default defineConfig({
  // Journeys import @engine and @schema for the engine of the build under test.
  tsconfig:
    process.env.DATABASE_ENGINE === "mariadb"
      ? "../../db/mariadb/tsconfig.json"
      : "../../tsconfig.json",
  testDir: "../browser",
  // Relative to this file; CI uploads test-results/ from the repository root.
  outputDir: "../../test-results",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  use: {
    baseURL: smokeOrigin,
    browserName: "chromium",
    trace: "off",
    // CI uses synthetic data only; keep the failing page for the uploaded test-results.
    screenshot: process.env.CI ? "only-on-failure" : "off",
    video: "off",
  },
  webServer: {
    command: "node scripts/smoke_server.mjs",
    // Relative to this file: run from the repository root.
    cwd: "../..",
    url: `${smokeOrigin}/api/health`,
    reuseExistingServer: false,
    // Shows the server's [smoke-watchdog] lines (paths only) next to a failing step.
    stdout: "pipe",
    timeout: 60_000,
  },
});
