import { createServer } from "node:http";
import mysql from "mysql2/promise";
import {
  configureMariaDbSession,
  mariaDbConnectionOptions,
} from "../../db/mariadb/connection.mjs";
import { mariaDbSchemaIsCurrent } from "../mariadb/migrations.mjs";

/*
 * A release serves only a database whose applied migrations match its reviewed
 * stream: an update is migrated (with the installer account, never by the
 * website) before it serves, and an older release refuses a newer schema.
 */

/** @returns {Promise<"current" | "pending" | "unavailable">} */
export async function schemaState(runtimeUrl) {
  let connection;
  try {
    connection = await mysql.createConnection(mariaDbConnectionOptions(runtimeUrl));
    await configureMariaDbSession(connection);
    return (await mariaDbSchemaIsCurrent(connection)) ? "current" : "pending";
  } catch {
    return "unavailable";
  } finally {
    await connection?.end().catch(() => undefined);
  }
}

const messages = {
  pending:
    "RotaPress is being updated. The operator must apply this release's database update (node scripts/release/cli.mjs upgrade), then restart the application.",
  unavailable:
    "RotaPress cannot reach its database right now. It will try again shortly.",
};

/**
 * Answers every request with 503 and exits after a minute, so the hosting panel's
 * process manager starts a fresh process (and checks the database again) on the
 * next request.
 */
export function startMaintenance(state, { env = process.env, exitAfterMs = 60_000 } = {}) {
  const text = messages[state] ?? messages.unavailable;
  const server = createServer((request, response) => {
    const json = (request.url ?? "").startsWith("/api/");
    response.writeHead(503, {
      "Content-Type": json ? "application/json" : "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "60",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    });
    response.end(json
      ? JSON.stringify({ status: state === "pending" ? "update_required" : "unavailable" })
      : `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RotaPress</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem"><h1>Temporarily unavailable</h1><p>${text}</p></body></html>`);
  });
  server.listen(Number(env.PORT) || 3000, env.HOSTNAME || undefined);
  if (exitAfterMs) setTimeout(() => process.exit(0), exitAfterMs).unref();
  console.error(JSON.stringify({ event: "release_maintenance", state }));
  return server;
}
