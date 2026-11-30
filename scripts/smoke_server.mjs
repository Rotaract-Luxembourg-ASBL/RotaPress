import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { startLumaFixture } from "../tests/browser/luma-provider-fixture.mjs";
import { smokePort, smokeOrigin } from "./smoke_origin.mjs";
import { compose } from "./local_common.mjs";

// DATABASE_ENGINE=mariadb serves a MariaDB build (built with the same variable)
// against the local MariaDB container from node scripts/pnpm.mjs mariadb:prepare.
const engine = process.env.DATABASE_ENGINE === "mariadb" ? "mariadb" : "postgresql";
const test = parseEnv(readFileSync(".local/test.env", "utf8"));
const local = parseEnv(readFileSync(".env.local", "utf8"));
const databaseUrl =
  engine === "mariadb"
    ? parseEnv(readFileSync(".local/mariadb-targets.env", "utf8"))
        .MARIADB_TEST_DATABASE_URL
    : test.DATABASE_URL;
const url = new URL(databaseUrl ?? "invalid:");
if (
  url.hostname !== "127.0.0.1" ||
  url.port !== (engine === "mariadb" ? "53306" : "55432") ||
  url.pathname !== "/rotapress_test"
) {
  throw new Error(
    "Browser checks require the dedicated disposable local test database.",
  );
}
const fixture = await startLumaFixture();
compose(["--profile", "development", "up", "--detach", "--wait", "mailpit"]);
if (!/^[a-f0-9]{64}$/.test(process.env.ROTAPRESS_TEST_ENCRYPTION_KEY ?? ""))
  throw new Error("Browser fixture key is required.");
const child = spawn(
  process.execPath,
  [
    // Logs slow requests and event-loop stalls to explain browser timeouts.
    "--import",
    pathToFileURL(resolve("scripts/smoke_watchdog.mjs")).href,
    "node_modules/next/dist/bin/next",
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    smokePort,
  ],
  {
    stdio: "inherit",
    windowsHide: true,
    env: {
      ...process.env,
      ...local,
      DATABASE_ENGINE: engine,
      DATABASE_URL: databaseUrl,
      APP_URL: smokeOrigin,
      PORT: smokePort,
      INTEGRATION_ENCRYPTION_KEY: process.env.ROTAPRESS_TEST_ENCRYPTION_KEY,
      LUMA_API_REQUESTS_ENABLED: "false",
      FORM_WEBHOOK_REQUESTS_ENABLED: "false",
      CALENDAR_FEED_REQUESTS_ENABLED: "false",
      EMAIL_REMOTE_DELIVERY_ENABLED: "false",
      ROTAPRESS_ENVIRONMENT: "test",
      EMAIL_PROVIDER: "development",
      LUMA_FIXTURE_ORIGIN: fixture.origin,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  fixture.close();
  process.exitCode = code ?? 1;
});
