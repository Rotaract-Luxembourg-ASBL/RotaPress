"use strict";
/*
 * Startup file of a prebuilt RotaPress release (cPanel Node.js Selector, Passenger,
 * Plesk or systemd): the release build copies it to `server.js`. Until private
 * settings exist it serves only the guided installer. Afterwards it loads the
 * website settings (never the installer account), checks that the database matches
 * this release, and starts Next.js from `app/next-server.js`. The release keeps
 * node_modules inside app/: CloudLinux's Node.js Selector reserves the application
 * root's node_modules for its own virtual environment.
 */
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseEnv } = require("node:util");

const websiteSettings = new Set([
  "ROTAPRESS_DEPLOYMENT",
  "ROTAPRESS_ENVIRONMENT",
  "ROTAPRESS_PROXY",
  "DATABASE_ENGINE",
  "DATABASE_URL",
  "APP_URL",
  "BETTER_AUTH_SECRET",
  "INTEGRATION_ENCRYPTION_KEY",
  "ROTAPRESS_DATA_DIR",
  "ROTAPRESS_CRON_KEY_SHA256",
  "EMAIL_PROVIDER",
  "EMAIL_REMOTE_DELIVERY_ENABLED",
  "EMAIL_FROM_NAME",
  "EMAIL_FROM_ADDRESS",
  "EMAIL_REPLY_TO",
  "RESEND_API_KEY",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USERNAME",
  "SMTP_PASSWORD",
  "LUMA_API_REQUESTS_ENABLED",
  "FORM_WEBHOOK_REQUESTS_ENABLED",
  "CALENDAR_FEED_REQUESTS_ENABLED",
]);

const fail = (error) => {
  // Never print settings, credentials or exception details from configuration.
  console.error(JSON.stringify({ event: "release_start_failed", code: error?.code ?? "START_FAILED" }));
  process.exitCode = 1;
};

async function main() {
  const { dataDirectory, dataFiles } = await import("./app/scripts/release/settings.mjs");
  const files = dataFiles(dataDirectory());
  if (!existsSync(files.runtime)) {
    const { startInstaller } = await import("./app/scripts/release/installer.mjs");
    startInstaller();
    return;
  }
  const settings = parseEnv(readFileSync(files.runtime, "utf8"));
  for (const [key, value] of Object.entries(settings))
    if (websiteSettings.has(key)) process.env[key] = value;
  process.env.ROTAPRESS_DATA_DIR = files.directory;
  process.env.NODE_ENV = "production";
  process.env.NEXT_TELEMETRY_DISABLED = "1";
  const { schemaState, startMaintenance } = await import("./app/scripts/release/gate.mjs");
  const state = await schemaState(process.env.DATABASE_URL);
  if (state !== "current") {
    startMaintenance(state);
    return;
  }
  // An automatic update waits for this record to know that its release started.
  try {
    const { writePrivate } = await import("./app/scripts/release/settings.mjs");
    const { name } = JSON.parse(readFileSync(join(__dirname, "RELEASE.json"), "utf8"));
    writePrivate(files.releaseStarted, `${JSON.stringify({ release: name, pid: process.pid, startedAt: new Date().toISOString() })}
`);
  } catch {
    // Never keep the website from starting.
  }
  // The administration shows this release's version and the update task's command.
  process.env.ROTAPRESS_RELEASE_ROOT = __dirname;
  require("./app/next-server.js");
}

main().catch(fail);
