import { execFile, execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv, promisify } from "node:util";
import { publishRelease, startReleaseFeed } from "../../tests/release/release-feed.mjs";

/*
 * The automatic-update rehearsal of release:check, on an installed site in the
 * stable application folder: a throwaway signing key that the installed release
 * trusts, a local stand-in for GitHub Releases, a stand-in for Passenger that
 * restarts the website when tmp/restart.txt changes, then
 *   1. a newer signed release: download, verify, backup, migrations, switch,
 *      restart and health check through the real updater command, on a site
 *      whose email settings are still in rotapress.env (an older installation):
 *      the activation saves them in the database and the next scheduled run
 *      removes them from the file;
 *   2. a newer release that never answers: the updater returns to the previous one.
 * Synthetic data only; everything binds to loopback.
 */

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** Restarts `node server.js` whenever tmp/restart.txt changes, as Passenger does. */
function passenger(site, env, servers) {
  const marker = join(site, "tmp", "restart.txt");
  const stamp = () => (existsSync(marker) ? statSync(marker).mtimeMs : 0);
  let seen = stamp();
  let child;
  const launch = () => {
    child = spawn(process.execPath, ["server.js"], { cwd: site, env, stdio: "ignore", windowsHide: true });
    servers.add(child);
    child.once("exit", () => servers.delete(child));
  };
  launch();
  const timer = setInterval(() => {
    if (stamp() === seen) return;
    seen = stamp();
    const previous = child;
    // A release that exited by itself (one that never answers) restarts at once.
    if (previous.exitCode !== null || previous.signalCode !== null) return launch();
    previous.once("exit", launch);
    previous.kill();
  }, 500);
  return {
    stop: () => new Promise((done) => {
      clearInterval(timer);
      if (child.exitCode !== null || child.signalCode !== null) return done(undefined);
      child.once("exit", () => done(undefined));
      child.kill();
    }),
  };
}

/** A copy of the built release under another version, trusting the throwaway key. */
function fabricate({ release, into, version, publicEntry, broken = false }) {
  const manifest = readJson(join(release, "RELEASE.json"));
  const name = `rotapress-${version}-${manifest.commit.slice(0, 12)}-mariadb`;
  const folder = join(into, name);
  cpSync(release, folder, { recursive: true, verbatimSymlinks: true });
  writeFileSync(join(folder, "RELEASE.json"), `${JSON.stringify({ ...manifest, name, version }, null, 2)}\n`);
  writeFileSync(join(folder, "app", "scripts", "release", "update-keys.json"), `${JSON.stringify({ keys: [publicEntry] })}\n`);
  // A release that never answers: its startup file exits at once.
  if (broken) writeFileSync(join(folder, "server.js"), "process.exit(1);\n");
  return { name, folder };
}

export async function rehearseUpdates({ release, site, work, dataDir, environment, origin, check, waitFor, servers, admin, database }) {
  const installed = readJson(join(site, "current.json")).release;
  const [major, minor, patch] = readJson(join(release, "RELEASE.json")).version.split(".").map(Number);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicEntry = { id: "rotapress-rehearsal-1", publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  writeFileSync(join(site, "releases", installed, "app", "scripts", "release", "update-keys.json"),
    `${JSON.stringify({ keys: [publicEntry] })}\n`);
  const feedFolder = join(work, "feed");
  const feed = await startReleaseFeed(feedFolder);
  const env = environment(dataDir, {
    ROTAPRESS_UPDATE_FEED: feed.url, ROTAPRESS_UPDATE_HEALTH_ORIGIN: origin, ROTAPRESS_UPDATE_HEALTH_SECONDS: "60",
  });
  const host = passenger(site, env, servers);
  // Asynchronous: the feed and the Passenger stand-in run in this process.
  const update = async () => JSON.parse((await promisify(execFile)(process.execPath, ["rotapress.mjs", "update", "--data", dataDir],
    { cwd: site, env, encoding: "utf8", windowsHide: true })).stdout);
  const status = () => readJson(join(dataDir, "update-status.json"));
  try {
    await waitFor("/api/health", (response) => response.status === 200, 240);
    const cron = execFileSync(process.execPath, ["rotapress.mjs", "cron"], { cwd: site, env, encoding: "utf8", windowsHide: true });
    check(cron.includes("cron.curl") && cron.includes(`${join(site, "rotapress.mjs")}" update --scheduled --data`),
      "cron prints the jobs task and the update task for the application folder");

    // An installation from before email accounts moved into the database keeps its sender in rotapress.env.
    const settingsFile = join(dataDir, "rotapress.env");
    const legacyPassword = randomBytes(12).toString("hex");
    await admin.query(`DELETE FROM \`${database}\`.email_connection`);
    appendFileSync(settingsFile, ["EMAIL_PROVIDER=\"smtp\"", "EMAIL_FROM_NAME=\"Release Check Club\"",
      "EMAIL_FROM_ADDRESS=\"club@rotapress-example.org\"", "SMTP_HOST=\"smtp.rotapress-example.org\"", "SMTP_PORT=\"587\"",
      "SMTP_USERNAME=\"release-check\"", `SMTP_PASSWORD="${legacyPassword}"`, ""].join("\n"));
    const mail = async () => (await admin.query(`SELECT source, is_default AS inUse, secret FROM \`${database}\`.email_connection`))[0];

    const next = fabricate({ release, into: join(work, "build-next"), version: `${major}.${minor}.${patch + 1}`, publicEntry });
    publishRelease({ release: next.folder, feed: feedFolder, privateKey });
    const updated = await update();
    const started = readJson(join(dataDir, "release-started.json"));
    check(updated.outcome === "updated" && readJson(join(site, "current.json")).release === next.name &&
      started.release === next.name && existsSync(join(site, "releases", installed)),
    "updater installs a newer signed release, restarts it and keeps the previous one", updated.message);
    check(status().lastResult?.kind === "updated" && readdirSync(join(site, "incoming")).length === 0 &&
      feed.requests.some((path) => path.endsWith(".tar.gz.sha256")),
    "update status records the result and leaves no download behind");
    const backups = readdirSync(join(dataDir, "backups")).map((name) => readJson(join(dataDir, "backups", name, "manifest.json")));
    check(backups.some((manifest) => manifest.reason === "update" && manifest.release?.name === next.name),
      "updater backs up before the switch");
    // The activation saves the account and leaves the file; the update task then
    // removes it while it still holds the update lock, after its own result email.
    // (Here the previous release already has that step; an older one leaves it to
    // the new release's next run.)
    const moved = await mail();
    const remaining = parseEnv(readFileSync(settingsFile, "utf8"));
    check(moved.length === 1 && moved[0].source === "installation" && Number(moved[0].inUse) === 1 &&
      !String(moved[0].secret).includes(legacyPassword) && !readFileSync(settingsFile, "utf8").includes(legacyPassword) &&
      !("EMAIL_PROVIDER" in remaining) && Boolean(remaining.INTEGRATION_ENCRYPTION_KEY) && status().emailSettings?.outcome === "kept",
    "an update saves rotapress.env's email account encrypted in the database, then removes it from the file under the update lock",
    status().emailSettings?.message);
    execFileSync(process.execPath, ["rotapress.mjs", "update", "--scheduled", "--data", dataDir], { cwd: site, env, windowsHide: true });
    check((await mail()).length === 1 && !readFileSync(settingsFile, "utf8").includes(legacyPassword),
      "the next scheduled run finds nothing left to move");
    await waitFor("/api/health", (response) => response.status === 200, 120);

    const broken = fabricate({ release, into: join(work, "build-broken"), version: `${major}.${minor}.${patch + 2}`, publicEntry, broken: true });
    publishRelease({ release: broken.folder, feed: feedFolder, privateKey });
    const rolledBack = await update();
    check(rolledBack.outcome === "rolled-back" && readJson(join(site, "current.json")).release === next.name &&
      status().hold?.version === `${major}.${minor}.${patch + 2}`,
    "updater returns to the previous release when the new one never answers", rolledBack.message);
    await waitFor("/api/health", (response) => response.status === 200, 120);
    check(readJson(join(dataDir, "release-started.json")).release === next.name, "the previous release serves again");
  } finally {
    await host.stop();
    await feed.close();
  }
}
