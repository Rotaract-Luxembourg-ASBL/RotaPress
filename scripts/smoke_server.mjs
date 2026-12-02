import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { startLumaFixture } from "../tests/browser/luma-provider-fixture.mjs";
import { crontabStandIn } from "../tests/release/crontab-stand-in.mjs";
import { startSmokeUpdateFeed } from "../tests/release/smoke-update-feed.mjs";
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
// Settings → Updates reads a release folder and a data folder shaped like a
// shared-hosting installation (B01); synthetic, recreated on every start.
const updates = resolve(".local", "smoke-updates");
const releaseName = "rotapress-0.1.0-0123456789ab-mariadb";
const releaseRoot = join(updates, "rotapress", "releases", releaseName);
rmSync(updates, { recursive: true, force: true });
mkdirSync(releaseRoot, { recursive: true });
mkdirSync(join(updates, "rotapress-data"), { mode: 0o700 });
writeFileSync(join(updates, "rotapress", "current.json"), `${JSON.stringify({ release: releaseName })}\n`);
const commit = "0123456789ab".padEnd(40, "0");
writeFileSync(join(releaseRoot, "RELEASE.json"), `${JSON.stringify({ name: releaseName, version: "0.1.0", commit,
  engine: "mariadb", migrations: [], updates: { repository: "example/rotapress" } })}\n`);
// Check for updates asks a signed loopback stand-in for GitHub Releases.
const releaseFeed = await startSmokeUpdateFeed({ updates, releaseRoot, commit });
// Settings → Updates adds the scheduled tasks to a stand-in crontab, never a real one.
const crontab = crontabStandIn(join(updates, "crontab"), {
  content: 'MAILTO=""\n15 3 * * * /usr/local/bin/other-task\n',
});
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
      ROTAPRESS_RELEASE_ROOT: releaseRoot,
      ROTAPRESS_DATA_DIR: join(updates, "rotapress-data"),
      ROTAPRESS_UPDATE_FEED: releaseFeed.url,
      ROTAPRESS_CRONTAB: crontab.command,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  fixture.close();
  void releaseFeed.close();
  process.exitCode = code ?? 1;
});
