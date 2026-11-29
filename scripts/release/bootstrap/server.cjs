"use strict";
/*
 * Startup file of the RotaPress application folder, the application root chosen
 * once in the hosting panel (Setup Node.js App). It starts the release named in
 * current.json. Automatic updates add a release and change only that file, so the
 * hosting panel never needs changing. Each release keeps its own node_modules
 * inside its app/ folder.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

let release;
try {
  release = JSON.parse(readFileSync(join(__dirname, "current.json"), "utf8")).release;
} catch {
  release = undefined;
}
if (typeof release !== "string" || !/^rotapress-[0-9A-Za-z.-]+-mariadb$/u.test(release)) {
  console.error(JSON.stringify({ event: "release_start_failed", code: "CURRENT_RELEASE_MISSING" }));
  process.exit(1);
}
require(join(__dirname, "releases", release, "server.js"));
