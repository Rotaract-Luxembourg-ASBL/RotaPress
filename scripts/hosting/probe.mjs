import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, statfsSync } from "node:fs";
import { connect } from "node:net";
import { cpus, freemem, homedir, totalmem } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { probeDatabase } from "./probe_database.mjs";

/*
 * Read-only host capability probe for shared Node hosting (for example cPanel).
 * Run it on the host from the RotaPress folder:  node scripts/hosting/probe.mjs
 * Optional: PROBE_MIGRATOR_URL / PROBE_RUNTIME_URL (mariadb:// URLs for dedicated
 * synthetic accounts), PROBE_SMTP_HOST / PROBE_SMTP_PORT, and --chromium.
 * It creates only uniquely named synthetic objects and removes them again. The
 * report never contains URLs, passwords, hostnames of databases or file contents.
 */

const read = (path) => { try { return readFileSync(path, "utf8").trim(); } catch { return null; } };
const command = (name, args) => {
  const result = spawnSync(name, args, { encoding: "utf8", timeout: 10_000, windowsHide: true });
  return result.error ? null : { status: result.status, output: `${result.stdout}${result.stderr}`.trim() };
};

function runtime(record) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  record("node", major === 24 && minor >= 21 ? "pass" : "fail", `Node ${process.version}; RotaPress needs Node 24.21 or newer 24.x`);
  const report = process.report?.getReport();
  record("platform", "info", `${process.platform} ${process.arch}, glibc ${report?.header?.glibcVersionRuntime ?? "unknown"}, ${cpus().length} CPU`);
  const cgroup = read("/sys/fs/cgroup/memory.max") ?? read("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  record("memory", "info", `host ${(totalmem() / 2 ** 30).toFixed(1)} GiB, free ${(freemem() / 2 ** 30).toFixed(1)} GiB, cgroup limit ${cgroup ?? "not visible"}`);
  const limits = read("/proc/self/limits");
  for (const name of ["Max processes", "Max address space", "Max open files"]) {
    const line = limits?.split("\n").find((entry) => entry.startsWith(name));
    if (line) record(`limit:${name}`, "info", line.replace(/\s{2,}/gu, " | "));
  }
  const lve = existsSync("/proc/lve") || existsSync("/etc/cloudlinux-release");
  record("environment", "info", [
    lve ? "CloudLinux/LVE detected" : "no CloudLinux marker",
    existsSync("/usr/local/cpanel") ? "cPanel present" : "no cPanel marker",
    process.env.PASSENGER_APP_ENV ? "running under Passenger" : "not under Passenger",
    process.env.SSH_CONNECTION ? "SSH session" : "no SSH session variable",
  ].join("; "));
}

function storage(record) {
  const home = homedir();
  try {
    const marker = mkdtempSync(resolve(home, ".rotapress-probe-"));
    rmdirSync(marker);
    record("storage:home", "pass", "home directory is writable for private data outside the web root");
  } catch (error) {
    record("storage:home", "fail", `cannot create and remove a temporary directory in the home directory (${error.code})`);
  }
  try {
    const stats = statfsSync(home);
    record("storage:free", "info", `${((stats.bavail * stats.bsize) / 2 ** 30).toFixed(2)} GiB filesystem free; check the account's own quota separately`);
  } catch {
    record("storage:free", "warn", "filesystem free space is unavailable");
  }
  record("storage:public_html", "info", existsSync(resolve(home, "public_html"))
    ? "public_html exists; keep releases, uploads, backups and secrets outside it"
    : "no public_html directory");
}

function tools(record) {
  const git = command("git", ["--version"]) ?? command("/usr/local/cpanel/3rdparty/bin/git", ["--version"]);
  record("git", git?.status === 0 ? "pass" : "warn", git?.status === 0 ? git.output : "git is unavailable");
  const cron = command("crontab", ["-l"]);
  const canReadCron = cron?.status === 0 || (cron?.status === 1 && /no crontab for/iu.test(cron.output));
  record("cron", canReadCron ? "pass" : "warn", canReadCron
    ? "crontab is available to this account" : "crontab CLI access was not verified; check the cPanel Cron Jobs page");
  const userns = read("/proc/sys/user/max_user_namespaces");
  const unshare = command("unshare", ["--user", "--map-root-user", "true"]);
  record("chromium:userns", unshare?.status === 0 ? "pass" : "warn",
    `max_user_namespaces=${userns ?? "unknown"}; unprivileged user namespace ${unshare?.status === 0 ? "allowed" : "denied"}`);
}

function tcp(host, port) {
  return new Promise((done) => {
    const socket = connect({ host, port, timeout: 5000 });
    socket.once("timeout", () => { socket.destroy(); done({ ok: false, detail: "timed out" }); });
    socket.once("error", (error) => done({ ok: false, detail: error.code ?? "connection failed" }));
    socket.once("connect", () => { done({ ok: true, detail: "TCP connection accepted" }); socket.destroy(); });
    socket.once("close", () => done({ ok: false, detail: "connection closed" }));
  });
}

async function network(record) {
  try {
    const resend = await fetch("https://api.resend.com", { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(5000) });
    record("network:resend", "pass", `Resend API responded over HTTPS (${resend.status})`);
  } catch {
    record("network:resend", "warn", "an HTTPS response from the Resend API was not verified");
  }
  const host = process.env.PROBE_SMTP_HOST;
  if (!host) return record("network:smtp", "info", "set PROBE_SMTP_HOST and PROBE_SMTP_PORT to test SMTP reachability");
  const port = Number(process.env.PROBE_SMTP_PORT ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    return record("network:smtp", "fail", "invalid probe SMTP port");
  const smtp = await tcp(host, port);
  record("network:smtp", smtp.ok ? "pass" : "warn", `SMTP port reachability: ${smtp.detail}`);
}

async function chromium(record) {
  if (!process.argv.includes("--chromium")) return;
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve(".local/browsers");
  try {
    const { chromium: browser } = await import("playwright-core");
    const instance = await browser.launch({ chromiumSandbox: true, timeout: 20_000 });
    await instance.close();
    record("chromium:sandbox", "pass", "pinned Chromium launched with its sandbox enabled");
  } catch {
    record("chromium:sandbox", "warn", "sandboxed Chromium unavailable; visual preview returns 503");
  }
}

export async function probeHost() {
  const checks = [];
  const record = (id, status, detail) => checks.push({ id, status, detail });
  runtime(record);
  storage(record);
  tools(record);
  await network(record);
  await chromium(record);
  await probeDatabase(record);
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const results = await probeHost();
  if (process.argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
  else for (const check of results) console.log(`${check.status.toUpperCase().padEnd(4)} ${check.id}: ${check.detail}`);
  process.exitCode = results.some((check) => check.status === "fail") ? 1 : 0;
}
