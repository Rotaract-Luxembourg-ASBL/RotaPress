// Loaded into the browser-check server with --import (scripts/smoke_server.mjs).
// Logs requests that stay open for seconds and event-loop stalls, so a browser
// timeout shows whether the server received the request and what held it.
// Logs method and path only: query strings can carry OAuth state or codes.
import { Server } from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";

const slowMs = 3_000;
const stallMs = 1_000;
const open = new Map();

const emit = Server.prototype.emit;
Server.prototype.emit = function watchedEmit(event, ...args) {
  if (event === "request") {
    const [request, response] = args;
    const entry = {
      method: request.method,
      path: String(request.url ?? "").split("?")[0],
      started: performance.now(),
      reported: false,
    };
    open.set(response, entry);
    const done = () => {
      if (!open.delete(response) || !entry.reported) return;
      const seconds = (performance.now() - entry.started) / 1000;
      console.log(`[smoke-watchdog] ${entry.method} ${entry.path} ended after ${seconds.toFixed(1)} s`);
    };
    response.once("finish", done);
    response.once("close", done);
  }
  return emit.call(this, event, ...args);
};

const delay = monitorEventLoopDelay({ resolution: 20 });
delay.enable();
setInterval(() => {
  const now = performance.now();
  for (const entry of open.values()) {
    if (entry.reported || now - entry.started < slowMs) continue;
    entry.reported = true;
    const seconds = (now - entry.started) / 1000;
    console.log(
      `[smoke-watchdog] ${entry.method} ${entry.path} open for ${seconds.toFixed(1)} s (${open.size} requests open)`,
    );
  }
  const worst = delay.max / 1e6;
  if (worst >= stallMs)
    console.log(`[smoke-watchdog] event loop stalled for up to ${(worst / 1000).toFixed(1)} s`);
  delay.reset();
}, 1_000).unref();
