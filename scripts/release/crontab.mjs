import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, constants, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";

/*
 * RotaPress's scheduled tasks in the hosting account's crontab, the file behind
 * cPanel's Cron Jobs page. The installer and Settings → Updates add them only
 * after the owner saw the exact lines and agreed. The `crontab` program runs as
 * the hosting account with fixed arguments (`-l` reads, `-` replaces from
 * standard input), a minimal environment and a short timeout; nothing passes
 * through a shell. RotaPress only appends one marked block: every line already
 * there stays byte for byte, nothing is removed, and a task that is already
 * listed, in any form, is never added again. Whether a task works is shown only
 * once it has run (the installation status page and Settings → Updates).
 * Node built-ins only: the website bundles this module.
 */

/**
 * @typedef {{ id: "jobs" | "update", command: string }} Task
 * @typedef {{ tasks: string[], fingerprint: string }} Consent
 * @typedef {Record<string, string | undefined>} Env
 * @typedef {"listed" | "other" | "missing"} TaskState
 * @typedef {{ available: true, states: Record<string, TaskState>, lines: string[], consent: Consent | null }
 *   | { available: false, reason: string, detail: string | null }} Inspection
 * @typedef {{ outcome: "added" | "nothing" | "changed" | "busy" | "unavailable" | "failed" | "unconfirmed",
 *   added?: string[], lines?: string[], states?: Record<string, TaskState>, reason?: string,
 *   detail?: string | null }} AddResult
 */

export const schedule = "*/5 * * * *";
export const taskIds = ["jobs", "update"];
const timeoutMs = 10_000;
const maximumBytes = 512 * 1024;
const lockStaleMs = 60_000;
const beginMarker = "# BEGIN RotaPress scheduled tasks";
const endMarker = "# END RotaPress scheduled tasks";

/** The scheduled jobs task: curl reads the address and key from the private cron.curl. */
export const jobsCommand = (dataDirectory) =>
  `curl --silent --show-error --fail --max-time 240 --config "${join(/* turbopackIgnore: true */ dataDirectory, "cron.curl")}"`;

/** A task's line in the crontab: every five minutes, as cPanel's "Once Per Five Minutes". */
export const cronLine = (task) => `${schedule} ${task.command}`;

/** What the owner agrees to: the tasks and a digest of their exact lines. */
export const consentFor = (tasks) => ({
  tasks: tasks.map((task) => task.id),
  fingerprint: createHash("sha256").update(tasks.map(cronLine).join("\n")).digest("hex"),
});

/** The marked block appended for these tasks. */
export const blockLines = (tasks, dataDirectory) => [
  `${beginMarker} for ${dataDirectory}`,
  ...tasks.map(cronLine),
  `${endMarker} for ${dataDirectory}`,
];

const unsafePath = process.platform === "win32" ? /["$`\r\n\0%]/u : /["$`\\\r\n\0%]/u;

/**
 * Only RotaPress's own commands for this data folder are added: the jobs command
 * exactly, or Node running this installation's rotapress.mjs (cli.mjs in a source
 * checkout) as the update task. Cron runs a line through the shell and reads % as a
 * line break, so no path may hold quotes, shell characters, % or line breaks.
 */
function ownTask(task, dataDirectory) {
  if (task.id === "jobs") return !unsafePath.test(dataDirectory) && task.command === jobsCommand(dataDirectory);
  if (task.id !== "update") return false;
  const parts = /^"([^"]+)" "([^"]+)" update --scheduled --data "([^"]+)"$/u.exec(task.command);
  return Boolean(parts) && parts.slice(1).every((part) => isAbsolute(part) && !unsafePath.test(part)) &&
    ["rotapress.mjs", "cli.mjs"].includes(basename(parts[2])) && parts[3] === dataDirectory;
}

/** Text in a line that shows it runs this installation's task, in whatever form. */
function signatures(task, dataDirectory) {
  if (task.id === "jobs") return [join(/* turbopackIgnore: true */ dataDirectory, "cron.curl")];
  const cli = /^"[^"]+" "([^"]+)"/u.exec(task.command)?.[1];
  return [`--data "${dataDirectory}"`, ...(cli ? [cli] : [])];
}

const isMarker = (line) => line.startsWith(beginMarker) || line.startsWith(endMarker);
const fields = (line) => {
  const parts = /^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/u.exec(line);
  return parts ? { when: parts.slice(1, 6).join(" "), command: parts[6].trim() } : null;
};

/**
 * Per task: "listed" (the exact line runs), "other" (a line mentions this
 * installation's task in another form: another schedule or command, or commented
 * out) or "missing".
 */
export function classify(text, tasks, dataDirectory) {
  const lines = text.split("\n").map((line) => line.replace(/\r$/u, "").trim());
  return Object.fromEntries(tasks.map((task) => {
    const marks = signatures(task, dataDirectory);
    let state = "missing";
    for (const line of lines) {
      if (!line || isMarker(line) || !marks.some((mark) => line.includes(mark))) continue;
      const parsed = line.startsWith("#") ? null : fields(line);
      if (parsed?.when === schedule && parsed.command === task.command) {
        state = "listed";
        break;
      }
      state = "other";
    }
    return [task.id, state];
  }));
}

/**
 * The crontab program: ROTAPRESS_CRONTAB (a stand-in for rehearsals), otherwise `crontab` on PATH.
 * @param {Env} [env]
 * @returns {string | null}
 */
export function findCrontab(env = process.env) {
  if (env.ROTAPRESS_CRONTAB) return isAbsolute(env.ROTAPRESS_CRONTAB) && isFile(env.ROTAPRESS_CRONTAB) ? env.ROTAPRESS_CRONTAB : null;
  for (const folder of String(env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(folder)) continue;
    const candidate = join(/* turbopackIgnore: true */ folder, "crontab");
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return null;
}
function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Only what crontab needs, never the website's settings; messages in English. */
const childEnvironment = (env) => Object.fromEntries(
  Object.entries({ PATH: env.PATH, HOME: env.HOME, USER: env.USER, LOGNAME: env.LOGNAME, SystemRoot: env.SystemRoot, LANG: "C", LC_ALL: "C" })
    .filter(([, value]) => typeof value === "string" && value.length > 0),
);

function run(program, args, input, env) {
  // A JavaScript stand-in runs through Node; the real crontab is an executable.
  const [file, parameters] = /\.m?js$/u.test(program) ? [process.execPath, [program, ...args]] : [program, args];
  return new Promise((resolve) => {
    const child = execFile(file, parameters, {
      encoding: "buffer", timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: maximumBytes,
      windowsHide: true, env: childEnvironment(env),
    }, (error, stdout, stderr) => resolve({
      code: error ? (typeof error.code === "number" ? error.code : null) : 0,
      timedOut: Boolean(error?.killed),
      failure: error && typeof error.code === "string" ? error.code : null,
      stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? ""),
      stderr: String(stderr ?? ""),
    }));
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input ?? undefined);
  });
}

const printable = (line) => [...line].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127).join("").trim();
/** The first line crontab printed, for "Technical details" (owner only, never logged). */
const detailOf = (result) => result.timedOut ? "crontab did not answer within 10 seconds."
  : result.failure ? `crontab could not run (${result.failure}).`
    : (result.stderr.split("\n").map(printable).find(Boolean) ?? `crontab stopped with code ${result.code}.`).slice(0, 200);

const notFound = "This hosting account does not let RotaPress use crontab, the program behind cPanel's Cron Jobs.";

/**
 * The current crontab as bytes; an account without one reads as empty.
 * @param {Env} [env]
 * @returns {Promise<{ ok: true, program: string, content: Buffer } | { ok: false, reason: string, detail: string | null }>}
 */
export async function readCrontab(env = process.env) {
  const program = findCrontab(env);
  if (!program) return { ok: false, reason: notFound, detail: null };
  const result = await run(program, ["-l"], null, env);
  if (result.code === 0) return { ok: true, program, content: result.stdout };
  if (result.code !== null && /no crontab for/iu.test(result.stderr)) return { ok: true, program, content: Buffer.alloc(0) };
  if (result.failure === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return { ok: false, reason: "Your scheduled tasks are too long for RotaPress to change safely.", detail: null };
  return { ok: false, reason: "Your hosting does not let RotaPress read the scheduled tasks from here.", detail: detailOf(result) };
}

const invalidPaths = {
  ok: false,
  reason: "This installation's folder names contain characters that cron cannot run safely.",
  detail: null,
};

/**
 * What adding would do now: each task's state, the exact lines RotaPress would
 * append for the missing tasks among `only`, and the consent that covers them.
 * @param {{ tasks: Task[], only?: string[], dataDirectory: string, env?: Env }} options
 * @returns {Promise<Inspection>}
 */
export async function inspectCrontab({ tasks, only = taskIds, dataDirectory, env = process.env }) {
  if (!tasks.every((task) => ownTask(task, dataDirectory))) return { available: false, ...invalidPaths };
  const current = await readCrontab(env);
  if (!current.ok) return { available: false, reason: current.reason, detail: current.detail };
  const states = classify(current.content.toString("utf8"), tasks, dataDirectory);
  const add = tasks.filter((task) => only.includes(task.id) && states[task.id] === "missing");
  return {
    available: true,
    states,
    lines: add.length ? blockLines(add, dataDirectory) : [],
    consent: add.length ? consentFor(add) : null,
  };
}

/** One change at a time across the installer and every website process. */
function acquire(dataDirectory) {
  const file = join(/* turbopackIgnore: true */ dataDirectory, "scheduled-tasks.lock");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, `${process.pid} ${new Date().toISOString()}\n`, { flag: "wx", mode: 0o600 });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(file).mtimeMs < lockStaleMs) return null;
        rmSync(file, { force: true });
      } catch {
        // Released meanwhile: try again.
      }
    }
  }
  return null;
}

const recordFile = (dataDirectory) => join(/* turbopackIgnore: true */ dataDirectory, "scheduled-tasks.json");

/**
 * When RotaPress added each task, for the status pages. Times only.
 * @param {string} dataDirectory
 * @returns {Partial<Record<"jobs" | "update", { addedAt: string, by: "installer" | "settings" }>>}
 */
export function readAdded(dataDirectory) {
  try {
    const saved = JSON.parse(readFileSync(recordFile(dataDirectory), "utf8"));
    return Object.fromEntries(taskIds.flatMap((id) => {
      const entry = saved?.[id];
      return typeof entry?.addedAt === "string" && !Number.isNaN(Date.parse(entry.addedAt)) && ["installer", "settings"].includes(entry.by)
        ? [[id, { addedAt: new Date(entry.addedAt).toISOString(), by: entry.by }]] : [];
    }));
  } catch {
    return {};
  }
}
function recordAdded(dataDirectory, ids, by, now) {
  const next = { ...readAdded(dataDirectory) };
  for (const id of ids) next[id] = { addedAt: new Date(now).toISOString(), by };
  const file = recordFile(dataDirectory);
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: 0o600, flag: "wx" });
  try {
    renameSync(temporary, file);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

/**
 * Appends the missing tasks among `only` that the owner agreed to (`consent` from
 * inspectCrontab). Refuses when the agreed lines no longer match this
 * installation's commands. Outcomes: added, nothing, changed, busy, unavailable,
 * failed (nothing written) and unconfirmed (written, but not seen afterwards).
 * @param {{ tasks: Task[], only?: string[], consent: Consent | null | undefined, dataDirectory: string,
 *   by: "installer" | "settings", env?: Env, now?: number }} options
 * @returns {Promise<AddResult>}
 */
export async function addToCrontab({ tasks, only = taskIds, consent, dataDirectory, by, env = process.env, now = Date.now() }) {
  if (!tasks.every((task) => ownTask(task, dataDirectory))) return { outcome: "unavailable", ...invalidPaths };
  const agreed = tasks.filter((task) => consent?.tasks?.includes(task.id));
  if (!agreed.length || agreed.length !== consent.tasks.length || consentFor(agreed).fingerprint !== consent.fingerprint)
    return { outcome: "changed" };
  const candidates = agreed.filter((task) => only.includes(task.id));
  if (!candidates.length) return { outcome: "nothing" };
  const release = acquire(dataDirectory);
  if (!release) return { outcome: "busy" };
  try {
    const current = await readCrontab(env);
    if (!current.ok) return { outcome: "unavailable", reason: current.reason, detail: current.detail };
    const states = classify(current.content.toString("utf8"), candidates, dataDirectory);
    const add = candidates.filter((task) => states[task.id] === "missing");
    if (!add.length) return { outcome: "nothing", states };
    const original = current.content;
    const lines = blockLines(add, dataDirectory);
    const separator = original.length && original[original.length - 1] !== 0x0a ? "\n" : "";
    const content = Buffer.concat([original, Buffer.from(`${separator}${lines.join("\n")}\n`)]);
    const written = await run(current.program, ["-"], content, env);
    const after = await readCrontab(env);
    const seen = after.ok && classify(after.content.toString("utf8"), add, dataDirectory);
    if (seen && add.every((task) => seen[task.id] === "listed")) {
      recordAdded(dataDirectory, add.map((task) => task.id), by, now);
      return { outcome: "added", added: add.map((task) => task.id), lines };
    }
    if (written.code !== 0 && after.ok)
      return { outcome: "failed", detail: detailOf(written) };
    return { outcome: "unconfirmed", detail: written.code === 0 ? null : detailOf(written) };
  } finally {
    release();
  }
}

const count = (ids) => (ids?.length === 1 ? "the scheduled task" : "the scheduled tasks");

/**
 * The result in plain words, for the installer's last page and Settings.
 * @param {AddResult} result
 */
export function describeOutcome(result) {
  switch (result.outcome) {
    case "added":
      return `RotaPress added ${count(result.added)} to your hosting account's Cron Jobs and changed nothing else there.`;
    case "nothing":
      return "Cron Jobs already lists these tasks, so RotaPress added nothing.";
    case "changed":
      return "The tasks to add changed since the page was shown, so RotaPress added nothing. Review the lines again.";
    case "busy":
      return "Another change to the scheduled tasks is running, so RotaPress added nothing. Try again in a minute.";
    case "unavailable":
      return `${result.reason} Nothing was changed.`;
    case "failed":
      return "Your hosting refused the change, so nothing was added.";
    default:
      return "RotaPress asked your hosting to add the tasks but could not confirm it. Open Cron Jobs in cPanel and check that each RotaPress line is listed once.";
  }
}
