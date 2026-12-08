import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/*
 * Builds the prebuilt MariaDB release for shared Node hosting: Next's traced
 * standalone server, its static assets and public files, the startup file and
 * installer, the reviewed MariaDB migrations, the operator commands and the
 * updater. Nothing compiles on the host. The archive holds the stable application
 * folder (rotapress/ with the bootstrap startup file, current.json and
 * releases/<name>/), so new installations never change their application root
 * when they update. Usage: node scripts/pnpm.mjs release:build [--allow-dirty]
 */

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { values } = parseArgs({ options: { "allow-dirty": { type: "boolean", default: false } } });
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

const commit = git("rev-parse", "HEAD");
// Where installations look for signed updates: GitHub Releases of this repository
// (GITHUB_REPOSITORY in CI, otherwise the origin remote). Unknown: updates stay off.
const repository = process.env.GITHUB_REPOSITORY ??
  /github\.com[/:]([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?$/u.exec(git("remote", "get-url", "origin"))?.[1] ?? null;
if (git("status", "--porcelain") && !values["allow-dirty"])
  throw new Error("Commit or stash changes first: a release must match one tested commit.");
// The Publish release workflow numbers every merge to main (ROTAPRESS_RELEASE_VERSION,
// for example 0.1.214); local builds use package.json's version.
const version = process.env.ROTAPRESS_RELEASE_VERSION ||
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
if (!/^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?$/u.test(version))
  throw new Error("Use a release version such as 0.1.214.");
const name = `rotapress-${version}-${commit.slice(0, 12)}-mariadb`;
const releases = join(root, ".local", "release");
const out = join(releases, name);

// Build-only placeholders, never used at runtime: installations read their own
// private settings. The local placeholder target satisfies startup validation
// while pages are collected; no database is contacted during the build.
const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
  cwd: root,
  stdio: "inherit",
  windowsHide: true,
  env: {
    ...process.env,
    ROTAPRESS_STANDALONE: "1",
    DATABASE_ENGINE: "mariadb",
    DATABASE_URL: "mariadb://rotapress_app:unused@127.0.0.1:3306/rotapress_test",
    ROTAPRESS_DEPLOYMENT: "local",
    APP_URL: "http://127.0.0.1:3000",
    BETTER_AUTH_SECRET: "build-only-placeholder-not-used-at-runtime",
    EMAIL_PROVIDER: "disabled",
    NEXT_TELEMETRY_DISABLED: "1",
  },
});
if (build.status !== 0) throw new Error("The MariaDB release build failed.");

// Layout: server.js, rotapress.mjs and RELEASE.json at the root; Next's traced
// server with its node_modules, and the release scripts, in app/. CloudLinux's
// Node.js Selector reserves the application root's node_modules for itself.
rmSync(out, { recursive: true, force: true });
mkdirSync(releases, { recursive: true });
const app = join(out, "app");
// Linux builds (CI) keep the standalone tree's relative pnpm links, which tar
// preserves; Windows links point into the local store, so they are copied.
cpSync(join(root, ".next", "standalone"), app, {
  recursive: true,
  ...(process.platform === "win32" ? { dereference: true } : { verbatimSymlinks: true }),
});
for (const leaked of ["tests", "docs", ".local", ".data", ".env", ".env.local"])
  if (existsSync(join(app, leaked)))
    throw new Error(`The traced server includes ${leaked}; fix the trace before releasing.`);
renameSync(join(app, "server.js"), join(app, "next-server.js"));
cpSync(join(root, ".next", "static"), join(app, ".next", "static"), { recursive: true });
cpSync(join(root, "public"), join(app, "public"), { recursive: true });
for (const stale of [".env", ".env.local", ".local", ".data"])
  rmSync(join(app, stale), { recursive: true, force: true });

const copy = (path, target = join("app", path)) => {
  mkdirSync(join(out, target, ".."), { recursive: true });
  cpSync(join(root, path), join(out, target), { recursive: true });
};
copy("scripts/release/server.cjs", "server.js");
writeFileSync(join(out, "rotapress.mjs"), `import "./app/scripts/release/cli.mjs";\n`);
mkdirSync(join(out, "tmp"));
for (const file of ["settings", "installer", "installer_http", "installer_pages", "installer_status_pages", "install_steps",
  "install_job", "hosting_checks", "owner_email", "credential_envelope", "email_accounts", "email_import", "cpanel", "crontab", "provisioning", "gate", "backup", "backup_archive", "backup_task",
  "owner_recovery", "owner_recovery_task", "restore_archive", "restore_steps", "restore_upload", "cli", "deploy",
  "layout", "private_file", "updater", "update_check", "update_manifest", "update_feed", "update_state", "update_steps", "update_notify"])
  copy(`scripts/release/${file}.mjs`);
copy("scripts/release/update-keys.json");
copy("scripts/release/bootstrap");
copy("scripts/mariadb/migrations.mjs");
copy("scripts/mariadb/schema_check.mjs");
copy("scripts/hosting/probe_database.mjs");
copy("db/mariadb/connection.mjs");
copy("db/mariadb/migrations");
// The installer and operator commands import mysql2 and nodemailer by name: expose the traced
// package and its transitive dependencies beside next. pnpm keeps each package's
// dependencies as siblings in its store folder, so walk those siblings.
const store = join(app, "node_modules", ".pnpm");
const storeEntries = existsSync(store) ? readdirSync(store) : [];
const packagesIn = (folder) =>
  readdirSync(folder).flatMap((entry) =>
    entry.startsWith("@") ? readdirSync(join(folder, entry)).map((name) => `${entry}/${name}`) : [entry]);
const exposed = new Set();
for (const queue = ["mysql2", "nodemailer"]; queue.length; ) {
  const name = queue.shift();
  if (exposed.has(name)) continue;
  exposed.add(name);
  const entry = storeEntries.find((candidate) =>
    candidate.startsWith(`${name.replace("/", "+")}@`) && existsSync(join(store, candidate, "node_modules", name)));
  if (!entry) {
    if (name === "mysql2" || name === "nodemailer") throw new Error(`The traced release lacks ${name}.`);
    continue; // Type-only peers (such as @types/node) are not traced.
  }
  const target = join(app, "node_modules", name);
  if (!existsSync(target))
    cpSync(join(store, entry, "node_modules", name), target, { recursive: true, dereference: true });
  for (const sibling of packagesIn(join(store, entry, "node_modules"))) if (sibling !== name) queue.push(sibling);
}
for (const dependency of ["mysql2", "nodemailer", "next"])
  if (!existsSync(join(app, "node_modules", dependency)))
    throw new Error(`The traced release lacks ${dependency}.`);
if (existsSync(join(out, "node_modules"))) throw new Error("The release root must not contain node_modules.");

const migrations = JSON.parse(readFileSync(join(root, "db/mariadb/migrations/meta/_journal.json"), "utf8"))
  .entries.map((entry) => entry.tag);
const manifest = {
  name,
  version,
  commit,
  engine: "mariadb",
  node: ">=24.21.0 <25",
  startupFile: "server.js",
  builtAt: new Date().toISOString(),
  migrations,
  updates: { repository },
};
writeFileSync(join(out, "RELEASE.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const archive = join(releases, `${name}.tar.gz`);
rmSync(archive, { force: true });
// The archive extracts to the stable application folder: rotapress/server.js and
// rotapress.mjs (bootstrap), current.json and releases/<name>/. The release moves
// into a temporary package folder for tar, then back.
const packageFolder = join(releases, `.package-${name}`);
const folder = join(packageFolder, "rotapress");
rmSync(packageFolder, { recursive: true, force: true });
mkdirSync(join(folder, "releases"), { recursive: true });
mkdirSync(join(folder, "tmp"));
cpSync(join(out, "app", "scripts", "release", "bootstrap", "server.cjs"), join(folder, "server.js"));
cpSync(join(out, "app", "scripts", "release", "bootstrap", "rotapress.mjs"), join(folder, "rotapress.mjs"));
writeFileSync(join(folder, "current.json"), `${JSON.stringify({ release: name })}\n`);
renameSync(out, join(folder, "releases", name));
try {
  // Relative names: GNU tar reads a drive letter (c:) as a remote host.
  execFileSync("tar", ["-czf", `${name}.tar.gz`, "-C", `.package-${name}`, "rotapress"], { cwd: releases, stdio: "inherit" });
} finally {
  renameSync(join(folder, "releases", name), out);
  rmSync(packageFolder, { recursive: true, force: true });
}
const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(`${archive}.sha256`, `${sha256}  ${name}.tar.gz\n`);
console.log(JSON.stringify({ release: out, archive, sha256, files: readdirSync(out).length }));
